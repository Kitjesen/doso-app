package expo.modules.mediacapture

import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger

fun main() {
  assertTrue(MediaCaptureCore.sanitizeMediaFileName("DOSO_SNAP_01.jpg", "mp4") == "DOSO_SNAP_01.jpg", "keeps valid jpg filename")
  assertTrue(MediaCaptureCore.sanitizeMediaFileName("../evil.mp4", "mp4").endsWith(".mp4"), "strips traversal")
  assertTrue(MediaCaptureCore.sanitizeMediaFileName("bad/name.jpg", "jpg").endsWith(".jpg"), "strips slash")

  assertTrue(MediaCaptureCore.evenDimension(1081) == 1080, "clamps odd dimension down to even")
  assertTrue(MediaCaptureCore.evenDimension(1) == 2, "clamps tiny dimension to 2")
  assertTrue(MediaCaptureCore.normalizeRotation(270) == 270, "preserves 270")
  assertTrue(MediaCaptureCore.normalizeRotation(-90) == 270, "normalizes negative angle")
  assertTrue(MediaCaptureCore.normalizeRotation(45) == 0, "falls back non-quadrant to 0")

  // 2x2 I420: Y=[1,2,3,4], U=[10], V=[20]
  val y = ByteBuffer.wrap(byteArrayOf(1, 2, 3, 4))
  val u = ByteBuffer.wrap(byteArrayOf(10))
  val v = ByteBuffer.wrap(byteArrayOf(20))

  val nv21 = MediaCaptureCore.packI420ToNv21(y, 2, u, 1, v, 1, 2, 2)
  assertBytesEqual(nv21, byteArrayOf(1, 2, 3, 4, 20, 10), "nv21 interleaved V,U")

  val nv12Dest = ByteBuffer.allocate(6)
  val nv12Written = MediaCaptureCore.packI420ToSemiPlanarNv12(y, 2, u, 1, v, 1, 2, 2, nv12Dest)
  assertTrue(nv12Written == 6, "nv12 written byte count")
  assertBytesEqual(nv12Dest.array(), byteArrayOf(1, 2, 3, 4, 10, 20), "nv12 interleaved U,V")

  val planarDest = ByteBuffer.allocate(6)
  val planarWritten = MediaCaptureCore.packI420ToPlanar(y, 2, u, 1, v, 1, 2, 2, planarDest)
  assertTrue(planarWritten == 6, "planar written byte count")
  assertBytesEqual(planarDest.array(), byteArrayOf(1, 2, 3, 4, 10, 20), "planar Y,U,V")

  // Padded-stride DirectByteBuffer test (stride > width) for NV21, NV12, and Planar
  val dy = ByteBuffer.allocateDirect(8) // 2 rows of stride 4, width 2 -> [1,2,99,99, 3,4,99,99]
  dy.put(byteArrayOf(1, 2, 99, 99, 3, 4, 99, 99)).flip()
  val du = ByteBuffer.allocateDirect(2).apply { put(byteArrayOf(10, 88)).flip() }
  val dv = ByteBuffer.allocateDirect(2).apply { put(byteArrayOf(20, 77)).flip() }
  assertBytesEqual(MediaCaptureCore.packI420ToNv21(dy, 4, du, 2, dv, 2, 2, 2), byteArrayOf(1, 2, 3, 4, 20, 10), "padded direct nv21")
  val dNv12 = ByteBuffer.allocateDirect(6)
  MediaCaptureCore.packI420ToSemiPlanarNv12(dy, 4, du, 2, dv, 2, 2, 2, dNv12)
  val dNv12Arr = ByteArray(6).also { dNv12.flip(); dNv12.get(it) }
  assertBytesEqual(dNv12Arr, byteArrayOf(1, 2, 3, 4, 10, 20), "padded direct nv12")
  val dPlanar = ByteBuffer.allocateDirect(6)
  MediaCaptureCore.packI420ToPlanar(dy, 4, du, 2, dv, 2, 2, 2, dPlanar)
  val dPlanarArr = ByteArray(6).also { dPlanar.flip(); dPlanar.get(it) }
  assertBytesEqual(dPlanarArr, byteArrayOf(1, 2, 3, 4, 10, 20), "padded direct planar")

  // Hardware MediaCodec KEY_STRIDE + KEY_SLICE_HEIGHT alignment test (simulates 1080->1088 HW encoders)
  val hwNv12 = ByteBuffer.allocate(4 * 4 + 4 * 1) // dstStride=4, dstSliceHeight=4 -> UV starts at offset 16
  val hwNv12Written = MediaCaptureCore.packI420ToSemiPlanarNv12(y, 2, u, 1, v, 1, 2, 2, hwNv12, dstStride = 4, dstSliceHeight = 4)
  assertTrue(hwNv12Written == 20, "hw padded nv12 written bytes")
  val hwNv12Bytes = hwNv12.array()
  assertTrue(hwNv12Bytes[0] == 1.toByte() && hwNv12Bytes[1] == 2.toByte() && hwNv12Bytes[4] == 3.toByte() && hwNv12Bytes[5] == 4.toByte(), "hw nv12 Y rows aligned to dstStride")
  assertTrue(hwNv12Bytes[16] == 10.toByte() && hwNv12Bytes[17] == 20.toByte(), "hw nv12 UV placed at dstStride * dstSliceHeight")

  val hwPlanar = ByteBuffer.allocate(4 * 4 + 2 * 2 * 2) // Y=16 bytes, U=4 bytes at 16, V=4 bytes at 20
  val hwPlanarWritten = MediaCaptureCore.packI420ToPlanar(y, 2, u, 1, v, 1, 2, 2, hwPlanar, dstStride = 4, dstSliceHeight = 4)
  assertTrue(hwPlanarWritten == 24, "hw padded planar written bytes")
  val hwPlanarBytes = hwPlanar.array()
  assertTrue(hwPlanarBytes[16] == 10.toByte() && hwPlanarBytes[20] == 20.toByte(), "hw planar U/V aligned to dstSliceHeight")

  // 16x4 unrolled 4-pair chroma interleave test (chromaW = 8)
  val y16 = ByteBuffer.allocateDirect(64).apply { for (i in 0 until 64) put(i.toByte()); flip() }
  val u16 = ByteBuffer.allocateDirect(16).apply { for (i in 0 until 16) put((100 + i).toByte()); flip() }
  val v16 = ByteBuffer.allocateDirect(16).apply { for (i in 0 until 16) put((200 + i).toByte()); flip() }
  val nv12_16 = ByteBuffer.allocateDirect(96)
  MediaCaptureCore.packI420ToSemiPlanarNv12(y16, 16, u16, 8, v16, 8, 16, 4, nv12_16)
  val nv12_16Arr = ByteArray(96).also { nv12_16.flip(); nv12_16.get(it) }
  for (i in 0 until 16) {
    assertTrue(nv12_16Arr[64 + i * 2] == (100 + i).toByte(), "unrolled nv12 U[$i]")
    assertTrue(nv12_16Arr[64 + i * 2 + 1] == (200 + i).toByte(), "unrolled nv12 V[$i]")
  }
  val nv21_16 = MediaCaptureCore.packI420ToNv21(y16, 16, u16, 8, v16, 8, 16, 4)
  for (i in 0 until 16) {
    assertTrue(nv21_16[64 + i * 2] == (200 + i).toByte(), "unrolled nv21 V[$i]")
    assertTrue(nv21_16[64 + i * 2 + 1] == (100 + i).toByte(), "unrolled nv21 U[$i]")
  }

  val gate = RecordingSlotGate<String>()
  val s1 = "session-1"
  val s2 = "session-2"
  assertTrue(gate.tryAcquire(s1), "acquires empty slot")
  assertTrue(!gate.tryAcquire(s2), "rejects concurrent session")
  assertTrue(gate.current() == s1, "returns current session")
  gate.release(s2)
  assertTrue(gate.current() == s1, "ignores unrelated release")
  assertTrue(gate.takeCurrent() == s1, "takes current session")
  assertTrue(gate.current() == null, "slot cleared after take")

  println("PASS: media capture core")
}

private fun assertTrue(cond: Boolean, message: String) {
  if (!cond) throw AssertionError(message)
}

private fun assertBytesEqual(actual: ByteArray, expected: ByteArray, message: String) {
  if (!actual.contentEquals(expected)) {
    throw AssertionError("$message: expected=${expected.contentToString()} actual=${actual.contentToString()}")
  }
}
