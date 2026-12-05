package expo.modules.mediacapture

import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean

class MediaCaptureModule : Module() {
  private val sessionGate = RecordingSlotGate<ActiveWebRtcRecording>()
  private val executor = Executors.newSingleThreadExecutor()
  private val galleryExecutor = Executors.newSingleThreadExecutor()
  private val destroyed = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("DosoMediaCapture")

    AsyncFunction("captureSnapshot") { pcId: Int, trackId: String, streamUrl: String, fileName: String, rotationDegrees: Int ->
      val reactContext = appContext.reactContext as? ReactContext
        ?: throw IllegalStateException("React 上下文未就绪，无法抓拍")
      val result = AndroidWebRtcCapture.captureSnapshot(
        reactContext = reactContext,
        pcId = pcId,
        trackId = trackId,
        streamUrl = streamUrl,
        fileName = fileName,
        rotationDegrees = rotationDegrees,
      )
      mapOf(
        "fileName" to result.fileName,
        "width" to result.width,
        "height" to result.height,
        "bytes" to result.bytes,
        "uri" to result.uriString,
        "locationLabel" to result.locationLabel,
      )
    }

    AsyncFunction("startRecording") { pcId: Int, trackId: String, streamUrl: String, fileName: String, rotationDegrees: Int ->
      val reactContext = appContext.reactContext as? ReactContext
        ?: throw IllegalStateException("React 上下文未就绪，无法开始录屏")
      if (sessionGate.current() != null) {
        throw IllegalStateException("当前已在录制视频中")
      }
      val safeName = MediaCaptureCore.sanitizeMediaFileName(fileName, "mp4")
      val session = ActiveWebRtcRecording.start(
        reactContext = reactContext,
        pcId = pcId,
        trackId = trackId,
        streamUrl = streamUrl,
        fileName = safeName,
        rotationDegrees = rotationDegrees,
      )
      if (!sessionGate.tryAcquire(session)) {
        session.cancelAndDiscard()
        throw IllegalStateException("当前已在录制视频中")
      }
      mapOf(
        "fileName" to safeName,
        "mimeType" to "video/mp4",
      )
    }

    AsyncFunction("stopRecording") {
      val session = sessionGate.takeCurrent()
        ?: throw IllegalStateException("当前没有进行中的录屏任务")
      val saved = session.stopAndSave()
      mapOf(
        "fileName" to saved.fileName,
        "durationMs" to saved.durationMs,
        "bytes" to saved.bytes,
        "mimeType" to saved.mimeType,
        "uri" to saved.uriString,
        "locationLabel" to saved.locationLabel,
      )
    }

    AsyncFunction("cancelRecording") {
      sessionGate.takeCurrent()?.cancelAndDiscard()
    }

    AsyncFunction("listMedia") { kindFilter: String?, promise: Promise ->
      val context = appContext.reactContext
      if (context == null || destroyed.get()) {
        promise.reject("MEDIA_CONTEXT_UNAVAILABLE", "上下文未就绪", null)
        return@AsyncFunction
      }
      try {
        galleryExecutor.execute {
          try {
            val items = AndroidMediaGallery.listMedia(context, kindFilter).map { it.toMap() }
            promise.resolve(items)
          } catch (e: Throwable) {
            promise.reject("MEDIA_LIST_FAILED", e.message ?: "读取失败", e)
          }
        }
      } catch (e: RejectedExecutionException) {
        promise.reject("MEDIA_MODULE_DESTROYED", "上下文已销毁", e)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("deleteMedia") { uris: List<String>, promise: Promise ->
      val context = appContext.reactContext
      if (context == null || destroyed.get()) {
        promise.reject("MEDIA_CONTEXT_UNAVAILABLE", "上下文未就绪", null)
        return@AsyncFunction
      }
      try {
        galleryExecutor.execute {
          try {
            val result = AndroidMediaGallery.deleteMedia(context, uris)
            promise.resolve(result)
          } catch (e: Throwable) {
            promise.reject("MEDIA_DELETE_FAILED", e.message ?: "删除失败", e)
          }
        }
      } catch (e: RejectedExecutionException) {
        promise.reject("MEDIA_MODULE_DESTROYED", "上下文已销毁", e)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("shareMedia") { uri: String, mimeType: String? ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("上下文未就绪")
      AndroidMediaGallery.shareMedia(context, appContext.currentActivity, uri, mimeType)
    }

    AsyncFunction("openMediaExternally") { uri: String, mimeType: String? ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("上下文未就绪")
      AndroidMediaGallery.openMediaExternally(context, appContext.currentActivity, uri, mimeType)
    }

    View(DosoVideoPlayerView::class) {
      Events("onPlaybackState")

      Prop("uri") { view: DosoVideoPlayerView, uri: String? ->
        view.setSourceUri(uri)
      }

      Prop("paused") { view: DosoVideoPlayerView, paused: Boolean ->
        view.setPaused(paused)
      }

      Prop("muted") { view: DosoVideoPlayerView, muted: Boolean ->
        view.setMuted(muted)
      }

      Prop("seekRequestMs") { view: DosoVideoPlayerView, seekMs: Int? ->
        if (seekMs != null && seekMs >= 0) {
          view.seekToPositionMs(seekMs)
        }
      }
    }

    OnActivityEntersBackground {
      if (destroyed.get()) return@OnActivityEntersBackground
      val pending = sessionGate.takeCurrent() ?: return@OnActivityEntersBackground
      try {
        executor.execute {
          try {
            pending.stopAndSave()
          } catch (_: Throwable) {
            pending.cancelAndDiscard()
          }
        }
      } catch (_: RejectedExecutionException) {
        pending.cancelAndDiscard()
      }
    }

    OnDestroy {
      destroyed.set(true)
      sessionGate.takeCurrent()?.cancelAndDiscard()
      executor.shutdownNow()
      galleryExecutor.shutdownNow()
    }
  }
}
