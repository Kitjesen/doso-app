package expo.modules.mediacapture

import java.nio.ByteBuffer

internal object MediaCaptureCore {
  private val SAFE_NAME_RE = Regex("^[A-Za-z0-9._-]+\\.(jpg|jpeg|mp4)$")

  private class RowScratch {
    var rowBuf = ByteArray(0)
    var uRowBuf = ByteArray(0)
    var vRowBuf = ByteArray(0)
    var uvRowBuf = ByteArray(0)

    fun ensureRow(size: Int): ByteArray {
      if (rowBuf.size < size) rowBuf = ByteArray(size)
      return rowBuf
    }

    fun ensureU(size: Int): ByteArray {
      if (uRowBuf.size < size) uRowBuf = ByteArray(size)
      return uRowBuf
    }

    fun ensureV(size: Int): ByteArray {
      if (vRowBuf.size < size) vRowBuf = ByteArray(size)
      return vRowBuf
    }

    fun ensureUv(size: Int): ByteArray {
      if (uvRowBuf.size < size) uvRowBuf = ByteArray(size)
      return uvRowBuf
    }
  }

  private val scratchTls = ThreadLocal.withInitial { RowScratch() }

  fun sanitizeMediaFileName(raw: String, fallbackExt: String): String {
    val ext = if (fallbackExt.equals("jpg", ignoreCase = true) || fallbackExt.equals("jpeg", ignoreCase = true)) {
      "jpg"
    } else {
      "mp4"
    }
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > 96 || trimmed.contains("..") || !SAFE_NAME_RE.matches(trimmed)) {
      return "DOSO_${System.currentTimeMillis()}.$ext"
    }
    return trimmed
  }

  fun evenDimension(value: Int): Int {
    if (value <= 2) return 2
    return value and 1.inv()
  }

  fun normalizeRotation(degrees: Int): Int {
    val mod = ((degrees % 360) + 360) % 360
    return when (mod) {
      90, 180, 270 -> mod
      else -> 0
    }
  }

  /**
   * Converts I420 planes to Android NV21 (Y plane followed by interleaved V, U bytes).
   * Uses contiguous bulk copy for Y, ThreadLocal row buffers (zero per-frame heap churn),
   * and 4-pair unrolled chroma interleaving.
   */
  fun packI420ToNv21(
    y: ByteBuffer,
    strideY: Int,
    u: ByteBuffer,
    strideU: Int,
    v: ByteBuffer,
    strideV: Int,
    width: Int,
    height: Int,
  ): ByteArray {
    require(width > 0 && height > 0) { "Dimensions must be positive" }
    val chromaWidth = (width + 1) / 2
    val chromaHeight = (height + 1) / 2
    val yBytes = width * height
    val out = ByteArray(yBytes + 2 * chromaWidth * chromaHeight)
    val yDup = y.duplicate()
    val uDup = u.duplicate()
    val vDup = v.duplicate()

    var dst = 0
    if (strideY == width) {
      yDup.position(0)
      yDup.get(out, 0, yBytes)
      dst = yBytes
    } else {
      for (row in 0 until height) {
        yDup.position(row * strideY)
        yDup.get(out, dst, width)
        dst += width
      }
    }

    val scratch = scratchTls.get()!!
    val uRowBuf = scratch.ensureU(chromaWidth)
    val vRowBuf = scratch.ensureV(chromaWidth)
    val unrollLimit = chromaWidth - 3
    for (row in 0 until chromaHeight) {
      uDup.position(row * strideU)
      uDup.get(uRowBuf, 0, chromaWidth)
      vDup.position(row * strideV)
      vDup.get(vRowBuf, 0, chromaWidth)
      var col = 0
      while (col < unrollLimit) {
        out[dst] = vRowBuf[col]
        out[dst + 1] = uRowBuf[col]
        out[dst + 2] = vRowBuf[col + 1]
        out[dst + 3] = uRowBuf[col + 1]
        out[dst + 4] = vRowBuf[col + 2]
        out[dst + 5] = uRowBuf[col + 2]
        out[dst + 6] = vRowBuf[col + 3]
        out[dst + 7] = uRowBuf[col + 3]
        dst += 8
        col += 4
      }
      while (col < chromaWidth) {
        out[dst++] = vRowBuf[col]
        out[dst++] = uRowBuf[col]
        col += 1
      }
    }
    return out
  }

  /**
   * Writes I420 into NV12 (YUV420SemiPlanar: Y then interleaved U, V) directly into target buffer.
   * Honors hardware MediaCodec KEY_STRIDE & KEY_SLICE_HEIGHT padding when provided (fixing 1080p
   * 1088-aligned HW encoders), uses zero-copy Y transfer when tightly packed, ThreadLocal row
   * scratch buffers, and 4-pair unrolled chroma interleaving.
   */
  fun packI420ToSemiPlanarNv12(
    y: ByteBuffer,
    strideY: Int,
    u: ByteBuffer,
    strideU: Int,
    v: ByteBuffer,
    strideV: Int,
    width: Int,
    height: Int,
    dest: ByteBuffer,
    dstStride: Int = 0,
    dstSliceHeight: Int = 0,
  ): Int {
    val w = evenDimension(width)
    val h = evenDimension(height)
    val outStride = if (dstStride >= w) dstStride else w
    val outSliceH = if (dstSliceHeight >= h) dstSliceHeight else h
    val chromaW = w / 2
    val chromaH = h / 2
    val uvPlaneOffset = outStride * outSliceH
    val required = uvPlaneOffset + outStride * chromaH
    require(dest.remaining() >= required) { "Destination buffer too small for NV12 frame" }

    val basePos = dest.position()
    val yDup = y.duplicate()
    val uDup = u.duplicate()
    val vDup = v.duplicate()
    val scratch = scratchTls.get()!!

    if (strideY == w && outStride == w) {
      yDup.position(0)
      yDup.limit(w * h)
      dest.put(yDup)
    } else {
      val rowBuf = scratch.ensureRow(w)
      for (row in 0 until h) {
        yDup.position(row * strideY)
        yDup.get(rowBuf, 0, w)
        dest.position(basePos + row * outStride)
        dest.put(rowBuf, 0, w)
      }
    }

    val uRowBuf = scratch.ensureU(chromaW)
    val vRowBuf = scratch.ensureV(chromaW)
    val uvRowBuf = scratch.ensureUv(w)
    val unrollLimit = chromaW - 3
    if (outStride == w && outSliceH == h) {
      dest.position(basePos + uvPlaneOffset)
    }
    for (row in 0 until chromaH) {
      uDup.position(row * strideU)
      uDup.get(uRowBuf, 0, chromaW)
      vDup.position(row * strideV)
      vDup.get(vRowBuf, 0, chromaW)
      var col = 0
      var outIdx = 0
      while (col < unrollLimit) {
        uvRowBuf[outIdx] = uRowBuf[col]
        uvRowBuf[outIdx + 1] = vRowBuf[col]
        uvRowBuf[outIdx + 2] = uRowBuf[col + 1]
        uvRowBuf[outIdx + 3] = vRowBuf[col + 1]
        uvRowBuf[outIdx + 4] = uRowBuf[col + 2]
        uvRowBuf[outIdx + 5] = vRowBuf[col + 2]
        uvRowBuf[outIdx + 6] = uRowBuf[col + 3]
        uvRowBuf[outIdx + 7] = vRowBuf[col + 3]
        col += 4
        outIdx += 8
      }
      while (col < chromaW) {
        uvRowBuf[outIdx] = uRowBuf[col]
        uvRowBuf[outIdx + 1] = vRowBuf[col]
        col += 1
        outIdx += 2
      }
      if (outStride != w || outSliceH != h) {
        dest.position(basePos + uvPlaneOffset + row * outStride)
      }
      dest.put(uvRowBuf, 0, w)
    }
    dest.position(basePos + required)
    return required
  }

  /**
   * Writes I420 planar (YUV420Planar: Y then U then V) directly into target buffer.
   * Honors hardware MediaCodec KEY_STRIDE & KEY_SLICE_HEIGHT padding when provided and uses
   * zero-copy direct ByteBuffer transfers whenever plane stride and slice height match.
   */
  fun packI420ToPlanar(
    y: ByteBuffer,
    strideY: Int,
    u: ByteBuffer,
    strideU: Int,
    v: ByteBuffer,
    strideV: Int,
    width: Int,
    height: Int,
    dest: ByteBuffer,
    dstStride: Int = 0,
    dstSliceHeight: Int = 0,
  ): Int {
    val w = evenDimension(width)
    val h = evenDimension(height)
    val outStride = if (dstStride >= w) dstStride else w
    val outSliceH = if (dstSliceHeight >= h) dstSliceHeight else h
    val chromaW = w / 2
    val chromaH = h / 2
    val outChromaStride = outStride / 2
    val outChromaSliceH = outSliceH / 2
    val yPlaneBytes = outStride * outSliceH
    val chromaPlaneBytes = outChromaStride * outChromaSliceH
    val required = yPlaneBytes + chromaPlaneBytes * 2
    require(dest.remaining() >= required) { "Destination buffer too small for I420 frame" }

    val basePos = dest.position()
    val yDup = y.duplicate()
    val uDup = u.duplicate()
    val vDup = v.duplicate()
    val scratch = scratchTls.get()!!

    if (strideY == w && outStride == w) {
      yDup.position(0)
      yDup.limit(w * h)
      dest.put(yDup)
    } else {
      val rowBuf = scratch.ensureRow(w)
      for (row in 0 until h) {
        yDup.position(row * strideY)
        yDup.get(rowBuf, 0, w)
        dest.position(basePos + row * outStride)
        dest.put(rowBuf, 0, w)
      }
    }

    val uOffset = basePos + yPlaneBytes
    val chromaBytes = chromaW * chromaH
    if (strideU == chromaW && outChromaStride == chromaW) {
      dest.position(uOffset)
      uDup.position(0)
      uDup.limit(chromaBytes)
      dest.put(uDup)
    } else {
      val cRowBuf = scratch.ensureU(chromaW)
      for (row in 0 until chromaH) {
        uDup.position(row * strideU)
        uDup.get(cRowBuf, 0, chromaW)
        dest.position(uOffset + row * outChromaStride)
        dest.put(cRowBuf, 0, chromaW)
      }
    }

    val vOffset = uOffset + chromaPlaneBytes
    if (strideV == chromaW && outChromaStride == chromaW) {
      dest.position(vOffset)
      vDup.position(0)
      vDup.limit(chromaBytes)
      dest.put(vDup)
    } else {
      val cRowBuf = scratch.ensureV(chromaW)
      for (row in 0 until chromaH) {
        vDup.position(row * strideV)
        vDup.get(cRowBuf, 0, chromaW)
        dest.position(vOffset + row * outChromaStride)
        dest.put(cRowBuf, 0, chromaW)
      }
    }
    dest.position(basePos + required)
    return required
  }
}

internal class RecordingSlotGate<T : Any> {
  private val lock = Any()
  private var active: T? = null

  fun tryAcquire(session: T): Boolean = synchronized(lock) {
    if (active != null) return false
    active = session
    true
  }

  fun current(): T? = synchronized(lock) { active }

  fun takeCurrent(): T? = synchronized(lock) {
    val current = active
    active = null
    current
  }

  fun release(session: T) {
    synchronized(lock) {
      if (active === session) {
        active = null
      }
    }
  }
}
