package expo.modules.robotwifi

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Size
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import java.util.EnumMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class QrScannerActivity : AppCompatActivity() {
  companion object {
    const val ACTION_QR_RESULT = "expo.modules.robotwifi.QR_RESULT"
    const val EXTRA_REQUEST_ID = "requestId"
    const val EXTRA_STATUS = "status"
    const val EXTRA_PAYLOAD = "payload"
    private const val LEGACY_HOTSPOT_SSID = "DOSOrobotics"
    private val HOTSPOT_PREFIX_REGEX = Regex("^DOSO[-_][A-Za-z0-9_-]{2,24}$", RegexOption.IGNORE_CASE)
    private val IPV4_OCTET_REGEX = Regex("^(0|[1-9][0-9]{0,2})$")
    private val HOST_PORT_REGEX = Regex("^(?:https?://)?([0-9.]+)(?::([0-9]{1,5}))?/?$", RegexOption.IGNORE_CASE)

    internal fun isValidHotspotSsid(raw: String?): Boolean {
      val s = raw?.trim().orEmpty()
      return s == LEGACY_HOTSPOT_SSID || HOTSPOT_PREFIX_REGEX.matches(s)
    }

    internal fun isValidWpa2Passphrase(raw: String?): Boolean {
      val s = raw?.trim().orEmpty()
      return s.length in 8..63
    }

    internal fun isStrictPrivateIpv4(host: String): Boolean {
      val parts = host.split('.')
      if (parts.size != 4) return false
      val nums = IntArray(4)
      for (i in 0..3) {
        if (!IPV4_OCTET_REGEX.matches(parts[i])) return false
        val v = parts[i].toIntOrNull() ?: return false
        if (v !in 0..255) return false
        nums[i] = v
      }
      return nums[0] == 10
        || (nums[0] == 172 && nums[1] in 16..31)
        || (nums[0] == 192 && nums[1] == 168)
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val analysisExecutor = Executors.newSingleThreadExecutor()
  private val resultDelivered = AtomicBoolean(false)
  private var requestId: String = ""
  private var camera: Camera? = null
  private var torchOn = false
  private var statusText: TextView? = null
  private var torchBtn: TextView? = null
  private var lastInvalidHintAtMs = 0L
  private var reusableYBuffer = ByteArray(0)
  private var reusableRowBuffer = ByteArray(0)

  private val qrReader: MultiFormatReader = MultiFormatReader().apply {
    val hints = EnumMap<DecodeHintType, Any>(DecodeHintType::class.java)
    hints[DecodeHintType.POSSIBLE_FORMATS] = listOf(BarcodeFormat.QR_CODE)
    hints[DecodeHintType.TRY_HARDER] = true
    setHints(hints)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    requestId = intent?.getStringExtra(EXTRA_REQUEST_ID)?.trim().orEmpty()

    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
      deliverAndFinish("permission_denied", null)
      return
    }

    val root = FrameLayout(this).apply {
      setBackgroundColor(Color.BLACK)
    }

    val previewView = PreviewView(this).apply {
      implementationMode = PreviewView.ImplementationMode.COMPATIBLE
      scaleType = PreviewView.ScaleType.FILL_CENTER
    }
    root.addView(
      previewView,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT),
    )

    val overlay = ViewfinderOverlay(this)
    root.addView(
      overlay,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT),
    )

    // Top controls bar: Back | Title | Torch
    val topBar = FrameLayout(this).apply {
      val padH = dp(18)
      val padV = dp(14)
      setPadding(padH, padV, padH, padV)
    }

    val backBtn = makePillButton("返回").apply {
      setOnClickListener { deliverAndFinish("cancelled", null) }
    }
    topBar.addView(
      backBtn,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.START or Gravity.CENTER_VERTICAL),
    )

    val titleView = TextView(this).apply {
      text = "扫码连狗"
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
      paint.isFakeBoldText = true
    }
    topBar.addView(
      titleView,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER),
    )

    val flashButton = makePillButton("手电").apply {
      visibility = View.GONE
      setOnClickListener { toggleTorch() }
    }
    torchBtn = flashButton
    topBar.addView(
      flashButton,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.END or Gravity.CENTER_VERTICAL),
    )

    root.addView(
      topBar,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP),
    )

    // Bottom concise hint pill
    val hintContainer = LinearLayout(this).apply {
      gravity = Gravity.CENTER
      setPadding(dp(16), 0, dp(16), dp(22))
    }
    val hintText = TextView(this).apply {
      text = "对准机身二维码"
      setTextColor(Color.parseColor("#F2F2F2"))
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
      setPadding(dp(14), dp(7), dp(14), dp(7))
      background = GradientDrawable().apply {
        setColor(Color.argb(178, 20, 20, 20))
        cornerRadius = dp(16).toFloat()
        setStroke(dp(1), Color.argb(46, 255, 255, 255))
      }
    }
    statusText = hintText
    hintContainer.addView(hintText)
    root.addView(
      hintContainer,
      FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM),
    )

    setContentView(root)
    startCamera(previewView)
  }

  private fun startCamera(previewView: PreviewView) {
    val providerFuture = ProcessCameraProvider.getInstance(this)
    providerFuture.addListener({
      if (isFinishing || isDestroyed) return@addListener
      try {
        val provider = providerFuture.get()
        val preview = Preview.Builder().build().also {
          it.surfaceProvider = previewView.surfaceProvider
        }
        @Suppress("DEPRECATION")
        val analyzer = ImageAnalysis.Builder()
          .setTargetResolution(Size(1280, 720))
          .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
          .build()
          .also { analysis ->
            analysis.setAnalyzer(analysisExecutor) { image ->
              analyzeFrame(image)
            }
          }
        val selector = CameraSelector.DEFAULT_BACK_CAMERA
        provider.unbindAll()
        val boundCamera = provider.bindToLifecycle(this, selector, preview, analyzer)
        camera = boundCamera
        if (boundCamera.cameraInfo.hasFlashUnit()) {
          torchBtn?.visibility = View.VISIBLE
        }
      } catch (_: Throwable) {
        deliverAndFinish("unavailable", null)
      }
    }, ContextCompat.getMainExecutor(this))
  }

  private fun analyzeFrame(image: ImageProxy) {
    try {
      if (resultDelivered.get()) return
      val plane = image.planes.firstOrNull() ?: return
      val buffer = plane.buffer
      val width = image.width
      val height = image.height
      if (width <= 0 || height <= 0) return

      val rowStride = plane.rowStride
      val neededY = width * height
      if (reusableYBuffer.size != neededY) {
        reusableYBuffer = ByteArray(neededY)
      }
      val yBytes = reusableYBuffer
      if (rowStride == width) {
        buffer.get(yBytes, 0, neededY)
      } else {
        if (reusableRowBuffer.size < rowStride) {
          reusableRowBuffer = ByteArray(rowStride)
        }
        val row = reusableRowBuffer
        for (r in 0 until height) {
          val remaining = buffer.remaining()
          if (remaining <= 0) break
          val toRead = minOf(rowStride, remaining)
          buffer.get(row, 0, toRead)
          System.arraycopy(row, 0, yBytes, r * width, minOf(width, toRead))
        }
      }

      val decoded = decodeQrFromY(yBytes, width, height) ?: return
      val clean = decoded.trim()
      if (clean.isEmpty()) return

      if (isSupportedRobotQr(clean)) {
        mainHandler.post {
          vibrateSuccess()
          deliverAndFinish("scanned", clean)
        }
      } else {
        val now = System.currentTimeMillis()
        if (now - lastInvalidHintAtMs > 1200L) {
          lastInvalidHintAtMs = now
          mainHandler.post { showInvalidHint() }
        }
      }
    } catch (_: Throwable) {
      // Ignore single-frame decode errors.
    } finally {
      image.close()
    }
  }

  private fun decodeQrFromY(yBytes: ByteArray, width: Int, height: Int): String? {
    // Center crop first for faster decode, then full frame fallback.
    val cropW = (width * 0.72f).toInt().coerceAtLeast(160).coerceAtMost(width)
    val cropH = (height * 0.72f).toInt().coerceAtLeast(160).coerceAtMost(height)
    val left = (width - cropW) / 2
    val top = (height - cropH) / 2
    val candidates = listOf(
      PlanarYUVLuminanceSource(yBytes, width, height, left, top, cropW, cropH, false),
      PlanarYUVLuminanceSource(yBytes, width, height, 0, 0, width, height, false),
    )
    for (source in candidates) {
      try {
        val bitmap = BinaryBitmap(HybridBinarizer(source))
        val result = qrReader.decodeWithState(bitmap)
        qrReader.reset()
        if (!result.text.isNullOrBlank()) return result.text
      } catch (_: Throwable) {
        qrReader.reset()
      }
    }
    return null
  }

  private fun isSupportedRobotQr(raw: String): Boolean {
    val trimmed = raw.trim()
    if (trimmed.isEmpty() || trimmed.length > 256) return false
    if (trimmed.startsWith("WIFI:", ignoreCase = true)) {
      val ssid = extractWifiField(trimmed, "S") ?: return false
      if (!isValidHotspotSsid(ssid)) return false
      val authType = (extractWifiField(trimmed, "T") ?: "").trim().uppercase()
      val pass = (extractWifiField(trimmed, "P") ?: "").trim()
      if (authType == "NOPASS") return true
      if (pass.isNotEmpty()) return isValidWpa2Passphrase(pass)
      return authType != "WPA" && authType != "WPA2" && authType != "SAE" && authType != "WEP"
    }
    if (trimmed.startsWith("doso://", ignoreCase = true)) {
      val uri = try { Uri.parse(trimmed) } catch (_: Throwable) { return false }
      val ssid = uri.getQueryParameter("ssid")
      if (!ssid.isNullOrBlank()) {
        if (!isValidHotspotSsid(ssid)) return false
        val pass = (uri.getQueryParameter("pass") ?: uri.getQueryParameter("password") ?: "").trim()
        return pass.isEmpty() || isValidWpa2Passphrase(pass)
      }
      val host = (uri.getQueryParameter("host") ?: uri.getQueryParameter("ip") ?: "").trim()
      if (host.isEmpty() || !isStrictPrivateIpv4(host)) return false
      val portRaw = uri.getQueryParameter("port")?.trim().orEmpty()
      if (portRaw.isNotEmpty()) {
        val port = portRaw.toIntOrNull() ?: return false
        if (port !in 1..65535) return false
      }
      return true
    }
    val ipMatch = HOST_PORT_REGEX.matchEntire(trimmed) ?: return false
    val host = ipMatch.groupValues.getOrNull(1).orEmpty()
    if (!isStrictPrivateIpv4(host)) return false
    val portStr = ipMatch.groupValues.getOrNull(2).orEmpty()
    if (portStr.isNotEmpty()) {
      val port = portStr.toIntOrNull() ?: return false
      if (port !in 1..65535) return false
    }
    return true
  }

  private fun extractWifiField(payload: String, key: String): String? {
    val body = payload.substring(5)
    var i = 0
    while (i < body.length) {
      val colon = body.indexOf(':', i)
      if (colon < 0) break
      val fieldKey = body.substring(i, colon).trim().uppercase()
      val value = StringBuilder()
      var j = colon + 1
      while (j < body.length) {
        val ch = body[j]
        if (ch == '\\' && j + 1 < body.length) {
          value.append(body[j + 1])
          j += 2
          continue
        }
        if (ch == ';') {
          j += 1
          break
        }
        value.append(ch)
        j += 1
      }
      if (fieldKey == key) return value.toString().trim()
      i = j
    }
    return null
  }

  private fun showInvalidHint() {
    val tv = statusText ?: return
    tv.text = "非设备码"
    tv.setTextColor(Color.parseColor("#FDE68A"))
    mainHandler.removeCallbacksAndMessages("hint")
    mainHandler.postDelayed({
      if (!isFinishing && !isDestroyed) {
        tv.text = "对准机身二维码"
        tv.setTextColor(Color.parseColor("#F2F2F2"))
      }
    }, 1500L)
  }

  private fun toggleTorch() {
    val cam = camera ?: return
    if (!cam.cameraInfo.hasFlashUnit()) return
    torchOn = !torchOn
    cam.cameraControl.enableTorch(torchOn)
    torchBtn?.text = if (torchOn) "关灯" else "手电"
  }

  private fun vibrateSuccess() {
    try {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      } ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vibrator.vibrate(VibrationEffect.createOneShot(45L, VibrationEffect.DEFAULT_AMPLITUDE))
      } else {
        @Suppress("DEPRECATION")
        vibrator.vibrate(45L)
      }
    } catch (_: Throwable) {
      // Ignore vibration failures.
    }
  }

  private fun makePillButton(label: String): TextView = TextView(this).apply {
    text = label
    setTextColor(Color.WHITE)
    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
    setPadding(dp(14), dp(7), dp(14), dp(7))
    background = GradientDrawable().apply {
      setColor(Color.argb(170, 28, 28, 28))
      cornerRadius = dp(16).toFloat()
      setStroke(dp(1), Color.argb(60, 255, 255, 255))
    }
  }

  private fun dp(value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()

  private fun deliverAndFinish(status: String, payload: String?) {
    if (resultDelivered.compareAndSet(false, true)) {
      val broadcast = Intent(ACTION_QR_RESULT).apply {
        setPackage(packageName)
        putExtra(EXTRA_REQUEST_ID, requestId)
        putExtra(EXTRA_STATUS, status)
        if (payload != null) putExtra(EXTRA_PAYLOAD, payload)
      }
      sendBroadcast(broadcast)
    }
    if (!isFinishing) finish()
  }

  override fun onDestroy() {
    mainHandler.removeCallbacksAndMessages(null)
    if (resultDelivered.compareAndSet(false, true)) {
      val broadcast = Intent(ACTION_QR_RESULT).apply {
        setPackage(packageName)
        putExtra(EXTRA_REQUEST_ID, requestId)
        putExtra(EXTRA_STATUS, "cancelled")
      }
      sendBroadcast(broadcast)
    }
    analysisExecutor.shutdownNow()
    super.onDestroy()
  }

  private class ViewfinderOverlay(context: Context) : View(context) {
    private val scrimPaint = Paint().apply {
      color = Color.argb(130, 0, 0, 0)
      style = Paint.Style.FILL
    }
    private val cornerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.WHITE
      style = Paint.Style.STROKE
      strokeWidth = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 3f, resources.displayMetrics)
      strokeCap = Paint.Cap.ROUND
    }
    private val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.argb(80, 255, 255, 255)
      style = Paint.Style.STROKE
      strokeWidth = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, 1f, resources.displayMetrics)
    }
    private val boxRect = RectF()

    override fun onDraw(canvas: Canvas) {
      super.onDraw(canvas)
      val w = width.toFloat()
      val h = height.toFloat()
      val boxSize = (minOf(w, h) * 0.56f).coerceIn(180f, 360f)
      val left = (w - boxSize) / 2f
      val top = (h - boxSize) / 2f
      val right = left + boxSize
      val bottom = top + boxSize
      boxRect.set(left, top, right, bottom)

      // 4 darkened outer strips around clear center window
      canvas.drawRect(0f, 0f, w, top, scrimPaint)
      canvas.drawRect(0f, bottom, w, h, scrimPaint)
      canvas.drawRect(0f, top, left, bottom, scrimPaint)
      canvas.drawRect(right, top, w, bottom, scrimPaint)

      canvas.drawRect(boxRect, borderPaint)

      val cornerLen = boxSize * 0.14f
      // Top-left
      canvas.drawLine(left, top, left + cornerLen, top, cornerPaint)
      canvas.drawLine(left, top, left, top + cornerLen, cornerPaint)
      // Top-right
      canvas.drawLine(right, top, right - cornerLen, top, cornerPaint)
      canvas.drawLine(right, top, right, top + cornerLen, cornerPaint)
      // Bottom-left
      canvas.drawLine(left, bottom, left + cornerLen, bottom, cornerPaint)
      canvas.drawLine(left, bottom, left, bottom - cornerLen, cornerPaint)
      // Bottom-right
      canvas.drawLine(right, bottom, right - cornerLen, bottom, cornerPaint)
      canvas.drawLine(right, bottom, right, bottom - cornerLen, cornerPaint)
    }
  }
}
