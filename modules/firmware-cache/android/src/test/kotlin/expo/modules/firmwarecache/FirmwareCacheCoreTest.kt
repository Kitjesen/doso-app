package expo.modules.firmwarecache

import com.sun.net.httpserver.HttpServer
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.URL
import java.nio.file.Files
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

fun main() {
  val root = Files.createTempDirectory("doso-fw-cache-test-").toFile()
  try {
    testContentRangeParser()
    testDownloadResumeAndAdversarial206(root)
    testConcurrentDownloadSerialization(root)
    testClearCacheAndPruneStaleApksIsolation(root)
    println("PASS: firmware cache core (real HttpServer + concurrency + adversarial 206 + APK isolation)")
  } finally {
    root.deleteRecursively()
  }
}

private fun sha256Hex(bytes: ByteArray): String {
  val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
  return FirmwareCacheCore.bytesToHex(digest)
}

private fun assertTrue(cond: Boolean, message: String) {
  if (!cond) throw AssertionError(message)
}

private fun openLocalHttp(urlStr: String, resumeOffset: Long): HttpURLConnection {
  val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
    requestMethod = "GET"
    connectTimeout = 5_000
    readTimeout = 5_000
    instanceFollowRedirects = false
    setRequestProperty("Accept-Encoding", "identity")
    if (resumeOffset > 0L) {
      setRequestProperty("Range", "bytes=$resumeOffset-")
    }
  }
  return conn
}

private fun testContentRangeParser() {
  val valid = FirmwareCacheCore.parseContentRange("bytes 500-999/1000")
  assertTrue(valid == ContentRangeSpec(500L, 999L, 1000L), "parses valid range")
  assertTrue(FirmwareCacheCore.isValidResumeRange(valid, 500L, 1000L), "accepts exact resume range")

  // Truncated 206 sub-range (Bug #9): ends at 600 instead of 999 -> MUST reject!
  val truncated = FirmwareCacheCore.parseContentRange("bytes 500-600/1000")
  assertTrue(truncated == ContentRangeSpec(500L, 600L, 1000L), "parses truncated sub-range")
  assertTrue(!FirmwareCacheCore.isValidResumeRange(truncated, 500L, 1000L), "must reject truncated 206 sub-range")

  // Wrong start offset -> MUST reject!
  val wrongStart = FirmwareCacheCore.parseContentRange("bytes 0-999/1000")
  assertTrue(!FirmwareCacheCore.isValidResumeRange(wrongStart, 500L, 1000L), "must reject mismatched start offset")

  // Wrong total size -> MUST reject!
  val wrongTotal = FirmwareCacheCore.parseContentRange("bytes 500-999/1200")
  assertTrue(!FirmwareCacheCore.isValidResumeRange(wrongTotal, 500L, 1000L), "must reject mismatched total length")

  // Wildcard total with exact start+end -> allowed
  val wildcard = FirmwareCacheCore.parseContentRange("bytes 500-999/*")
  assertTrue(FirmwareCacheCore.isValidResumeRange(wildcard, 500L, 1000L), "accepts exact wildcard range")

  // Malformed headers -> null
  assertTrue(FirmwareCacheCore.parseContentRange("bytes 900-500/1000") == null, "rejects inverted range")
  assertTrue(FirmwareCacheCore.parseContentRange("bytes 500-1000/1000") == null, "rejects end >= total")
  assertTrue(FirmwareCacheCore.parseContentRange("invalid") == null, "rejects garbage header")
}

private fun testDownloadResumeAndAdversarial206(root: File) {
  val payload = ByteArray(128 * 1024) { i -> ((i * 31 + 7) and 0xff).toByte() }
  val expectedSha = sha256Hex(payload)
  val totalLen = payload.size.toLong()
  val halfLen = payload.size / 2

  var mode = "full"
  val hits = AtomicInteger(0)
  val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
  server.createContext("/pkg.bin") { ex ->
    hits.incrementAndGet()
    val rangeHdr = ex.requestHeaders.getFirst("Range")
    when {
      mode == "corrupt" -> {
        val bad = payload.copyOf()
        bad[bad.size / 2] = (bad[bad.size / 2].toInt() xor 0xff).toByte()
        ex.sendResponseHeaders(200, bad.size.toLong())
        ex.responseBody.use { it.write(bad) }
      }
      mode == "truncated206" && rangeHdr != null -> {
        // Adversarial proxy: returns 206 covering only 1024 bytes instead of remaining half!
        val slice = payload.copyOfRange(halfLen, halfLen + 1024)
        ex.responseHeaders.add("Content-Range", "bytes $halfLen-${halfLen + 1023}/$totalLen")
        ex.sendResponseHeaders(206, slice.size.toLong())
        ex.responseBody.use { it.write(slice) }
      }
      mode == "wrongOffset206" && rangeHdr != null -> {
        // Adversarial server: returns 206 starting at byte 0 even though client asked for bytes=halfLen-!
        ex.responseHeaders.add("Content-Range", "bytes 0-${totalLen - 1}/$totalLen")
        ex.sendResponseHeaders(206, totalLen)
        ex.responseBody.use { it.write(payload) }
      }
      mode == "status416" && rangeHdr != null -> {
        ex.sendResponseHeaders(416, -1)
        ex.responseBody.close()
      }
      rangeHdr != null && rangeHdr.startsWith("bytes=") -> {
        val start = rangeHdr.removePrefix("bytes=").substringBefore("-").toInt()
        val slice = payload.copyOfRange(start, payload.size)
        ex.responseHeaders.add("Content-Range", "bytes $start-${payload.size - 1}/$totalLen")
        ex.sendResponseHeaders(206, slice.size.toLong())
        ex.responseBody.use { it.write(slice) }
      }
      else -> {
        ex.sendResponseHeaders(200, totalLen)
        ex.responseBody.use { it.write(payload) }
      }
    }
  }
  server.start()
  val url = "http://127.0.0.1:${server.address.port}/pkg.bin"
  val core = FirmwareCacheCore(minFreeSpaceBufferBytes = 0L, progressIntervalMs = 0L)
  val dir = File(root, "case-resume").apply { mkdirs() }

  try {
    // 1. Clean full download + cache reuse (with stray .part cleanup)
    val r1 = core.downloadToCache(dir, "fw-v1.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    assertTrue(!r1.reusedCache && r1.sha256 == expectedSha && r1.sizeBytes == totalLen, "clean download succeeds")
    assertTrue(File(dir, "fw-v1.tar.gz").readBytes().contentEquals(payload), "committed bytes exact")
    assertTrue(!File(dir, "fw-v1.tar.gz.part").exists(), "no lingering .part after commit")

    // Re-download with stray .part should hit verified cache with 0 HTTP requests and delete stray .part
    File(dir, "fw-v1.tar.gz.part").writeBytes(byteArrayOf(1, 2, 3))
    val hitsBeforeReuse = hits.get()
    val rReuse = core.downloadToCache(dir, "fw-v1.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    assertTrue(rReuse.reusedCache && hits.get() == hitsBeforeReuse, "verified finalFile skips network")
    assertTrue(!File(dir, "fw-v1.tar.gz.part").exists(), "stray .part deleted on cache reuse")

    // 2. Real valid HTTP 206 resume from exact half .part file
    File(dir, "fw-v2.tar.gz.part").writeBytes(payload.copyOfRange(0, halfLen))
    val r2 = core.downloadToCache(dir, "fw-v2.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    assertTrue(r2.resumedFromBytes == halfLen.toLong(), "resumed from exact half offset")
    assertTrue(File(dir, "fw-v2.tar.gz").readBytes().contentEquals(payload), "206 resumed bytes exact")

    // 3. Adversarial truncated 206 -> MUST reject bad 206, restart cleanly from 0, and succeed!
    mode = "truncated206"
    File(dir, "fw-trunc.tar.gz.part").writeBytes(payload.copyOfRange(0, halfLen))
    val rTrunc = core.downloadToCache(dir, "fw-trunc.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    assertTrue(rTrunc.resumedFromBytes == 0L && rTrunc.sha256 == expectedSha, "truncated 206 cleanly restarted from 0")
    assertTrue(File(dir, "fw-trunc.tar.gz").readBytes().contentEquals(payload), "restarted file exact")

    // 4. Adversarial wrong-offset 206 -> MUST reject and restart cleanly from 0!
    mode = "wrongOffset206"
    File(dir, "fw-wrongoff.tar.gz.part").writeBytes(payload.copyOfRange(0, halfLen))
    val rWrong = core.downloadToCache(dir, "fw-wrongoff.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    assertTrue(rWrong.resumedFromBytes == 0L && rWrong.sha256 == expectedSha, "wrong-offset 206 cleanly restarted")

    // 5. HTTP 416 -> MUST discard stale .part and restart cleanly from 0!
    mode = "status416"
    File(dir, "fw-416.tar.gz.part").writeBytes(payload.copyOfRange(0, halfLen))
    val r416 = core.downloadToCache(dir, "fw-416.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    assertTrue(r416.resumedFromBytes == 0L && r416.sha256 == expectedSha, "416 cleanly restarted")

    // 6. Corrupted server payload -> MUST throw artifact_hash_mismatch and delete bad .part!
    mode = "corrupt"
    var hashMismatchCaught = false
    try {
      core.downloadToCache(dir, "fw-bad.tar.gz", totalLen, expectedSha, { off -> openLocalHttp(url, off) })
    } catch (e: IOException) {
      hashMismatchCaught = e.message == "artifact_hash_mismatch"
    }
    assertTrue(hashMismatchCaught, "corrupted payload threw artifact_hash_mismatch")
    assertTrue(!File(dir, "fw-bad.tar.gz").exists() && !File(dir, "fw-bad.tar.gz.part").exists(), "bad file & .part deleted")
  } finally {
    server.stop(0)
  }
}

private fun testConcurrentDownloadSerialization(root: File) {
  val payload = ByteArray(256 * 1024) { i -> ((i * 17 + 3) and 0xff).toByte() }
  val expectedSha = sha256Hex(payload)
  val hits = AtomicInteger(0)

  val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
  server.createContext("/race.apk") { ex ->
    hits.incrementAndGet()
    Thread.sleep(80)
    ex.sendResponseHeaders(200, payload.size.toLong())
    ex.responseBody.use { it.write(payload) }
  }
  server.start()
  val url = "http://127.0.0.1:${server.address.port}/race.apk"
  val core = FirmwareCacheCore(minFreeSpaceBufferBytes = 0L, progressIntervalMs = 0L)
  val dir = File(root, "case-race").apply { mkdirs() }
  val pool = Executors.newFixedThreadPool(4)

  try {
    val startGate = CountDownLatch(1)
    val futures = (0 until 4).map {
      pool.submit<DownloadResult> {
        startGate.await(5, TimeUnit.SECONDS)
        core.downloadToCache(dir, "doso-app-18-race1234.apk", payload.size.toLong(), expectedSha, { off -> openLocalHttp(url, off) })
      }
    }
    startGate.countDown()
    val results = futures.map { it.get(15, TimeUnit.SECONDS) }
    assertTrue(hits.get() == 1, "4 concurrent downloads for same cacheKey must issue exactly 1 HTTP request, got ${hits.get()}")
    assertTrue(results.count { !it.reusedCache } == 1 && results.count { it.reusedCache } == 3, "1 downloader + 3 cache reusers")
    assertTrue(File(dir, "doso-app-18-race1234.apk").readBytes().contentEquals(payload), "no concurrent .part corruption")
  } finally {
    pool.shutdownNow()
    server.stop(0)
  }
}

private fun testClearCacheAndPruneStaleApksIsolation(root: File) {
  val dir = File(root, "case-isolation").apply { mkdirs() }
  val core = FirmwareCacheCore(minFreeSpaceBufferBytes = 0L, progressIntervalMs = 0L)

  // Seed firmware, metadata, old APK, target APK, and an actively downloading newer APK.
  core.writeMetadata(dir, """{"rel-1":{"version":"1.0.0"}}""")
  File(dir, "rel-1__brainstem.tar.gz").writeBytes(byteArrayOf(1, 2, 3, 4))
  File(dir, "doso-app-16-old00000.apk").writeBytes(byteArrayOf(9, 9, 9))
  File(dir, "doso-app-17-keep1111.apk").writeBytes(byteArrayOf(8, 8, 8))

  // 1. clearFirmwareCache MUST remove firmware + metadata while preserving ALL doso-app-*.apk files!
  core.clearFirmwareCache(dir)
  assertTrue(!File(dir, FirmwareCacheCore.META_FILE_NAME).exists(), "metadata cleared")
  assertTrue(!File(dir, "rel-1__brainstem.tar.gz").exists(), "firmware artifact cleared")
  assertTrue(File(dir, "doso-app-16-old00000.apk").isFile, "old APK preserved by clearFirmwareCache")
  assertTrue(File(dir, "doso-app-17-keep1111.apk").isFile, "current APK preserved by clearFirmwareCache")

  // 2. pruneStaleApks while another newer APK download is actively streaming MUST NOT delete the active .part!
  val payload = ByteArray(64 * 1024) { i -> (i and 0xff).toByte() }
  val expectedSha = sha256Hex(payload)
  val inStreamLatch = CountDownLatch(1)
  val releaseStreamLatch = CountDownLatch(1)

  val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
  server.createContext("/v18.apk") { ex ->
    ex.sendResponseHeaders(200, payload.size.toLong())
    ex.responseBody.use { out ->
      out.write(payload, 0, payload.size / 2)
      out.flush()
      inStreamLatch.countDown()
      releaseStreamLatch.await(5, TimeUnit.SECONDS)
      out.write(payload, payload.size / 2, payload.size - payload.size / 2)
    }
  }
  server.start()
  val url = "http://127.0.0.1:${server.address.port}/v18.apk"
  val pool = Executors.newSingleThreadExecutor()
  try {
    val activeKey = "doso-app-18-active99.apk"
    val activeFuture = pool.submit<DownloadResult> {
      core.downloadToCache(dir, activeKey, payload.size.toLong(), expectedSha, { off -> openLocalHttp(url, off) })
    }
    assertTrue(inStreamLatch.await(5, TimeUnit.SECONDS), "active v18 download reached mid-stream")
    assertTrue(core.isDownloadActive(activeKey), "activeDownloadKeys tracks v18 mid-stream")

    val pruned = core.pruneStaleApks(dir, "doso-app-17-keep1111.apk")
    assertTrue(pruned == 1, "expected exactly 1 stale APK deleted (v16), got $pruned")
    assertTrue(!File(dir, "doso-app-16-old00000.apk").exists(), "stale v16 APK deleted")
    assertTrue(File(dir, "doso-app-17-keep1111.apk").isFile, "kept v17 APK intact")
    assertTrue(File(dir, "$activeKey.part").isFile, "in-flight v18 .apk.part MUST NOT be deleted mid-download!")

    releaseStreamLatch.countDown()
    val completed = activeFuture.get(10, TimeUnit.SECONDS)
    assertTrue(completed.sha256 == expectedSha && File(dir, activeKey).readBytes().contentEquals(payload), "v18 completed cleanly after concurrent prune")
  } finally {
    releaseStreamLatch.countDown()
    pool.shutdownNow()
    server.stop(0)
  }
}
