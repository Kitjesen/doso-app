package expo.modules.mediacapture

import android.content.Context
import android.graphics.Color
import android.media.MediaPlayer
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.FrameLayout
import android.widget.VideoView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class DosoVideoPlayerView(
  context: Context,
  appContext: AppContext,
) : ExpoView(context, appContext) {
  private val onPlaybackState by EventDispatcher()
  private val videoView = VideoView(context)
  private val mainHandler = Handler(Looper.getMainLooper())

  private var currentUri: String? = null
  private var wantPaused: Boolean = false
  private var wantMuted: Boolean = false
  private var isPrepared: Boolean = false
  private var isEnded: Boolean = false
  private var durationMs: Int = 0
  private var mediaPlayer: MediaPlayer? = null

  private val progressTicker = object : Runnable {
    override fun run() {
      if (!isPrepared) return
      val playing = try { videoView.isPlaying } catch (_: Throwable) { false }
      val pos = try { videoView.currentPosition } catch (_: Throwable) { 0 }
      emitState(playing = playing, positionMs = pos, ready = true, ended = false, error = null)
      if (playing) {
        mainHandler.postDelayed(this, 250L)
      }
    }
  }

  init {
    setBackgroundColor(Color.BLACK)
    val params = FrameLayout.LayoutParams(
      FrameLayout.LayoutParams.MATCH_PARENT,
      FrameLayout.LayoutParams.MATCH_PARENT,
      Gravity.CENTER,
    )
    addView(videoView, params)
    videoView.setZOrderMediaOverlay(true)

    videoView.setOnPreparedListener { mp ->
      mediaPlayer = mp
      isPrepared = true
      isEnded = false
      durationMs = mp.duration.coerceAtLeast(0)
      applyVolume(mp)
      if (wantPaused) {
        videoView.seekTo(1)
        videoView.pause()
        emitState(playing = false, positionMs = 0, ready = true, ended = false, error = null)
      } else {
        videoView.start()
        emitState(playing = true, positionMs = 0, ready = true, ended = false, error = null)
        scheduleTick()
      }
    }

    videoView.setOnCompletionListener {
      stopTick()
      isEnded = true
      wantPaused = true
      emitState(playing = false, positionMs = durationMs, ready = true, ended = true, error = null)
    }

    videoView.setOnErrorListener { _, _, _ ->
      stopTick()
      isPrepared = false
      emitState(playing = false, positionMs = 0, ready = false, ended = false, error = "无法播放视频")
      true
    }
  }

  fun setSourceUri(uri: String?) {
    val clean = uri?.trim()?.takeIf { it.isNotEmpty() }
    if (clean == currentUri) return
    currentUri = clean
    stopTick()
    isPrepared = false
    isEnded = false
    durationMs = 0
    mediaPlayer = null
    if (clean == null) {
      try { videoView.stopPlayback() } catch (_: Throwable) {}
      return
    }
    try {
      videoView.setVideoURI(Uri.parse(clean))
    } catch (_: Throwable) {
      emitState(playing = false, positionMs = 0, ready = false, ended = false, error = "视频地址无效")
    }
  }

  fun setPaused(paused: Boolean) {
    wantPaused = paused
    if (!isPrepared) return
    if (paused) {
      stopTick()
      if (videoView.isPlaying) {
        videoView.pause()
      }
      val pos = try { videoView.currentPosition } catch (_: Throwable) { 0 }
      emitState(playing = false, positionMs = pos, ready = true, ended = false, error = null)
    } else {
      val pos = try { videoView.currentPosition } catch (_: Throwable) { 0 }
      val restarted = isEnded || (durationMs > 0 && pos >= durationMs - 150)
      if (restarted) {
        videoView.seekTo(0)
        isEnded = false
      }
      videoView.start()
      emitState(
        playing = true,
        positionMs = if (restarted) 0 else videoView.currentPosition,
        ready = true,
        ended = false,
        error = null,
      )
      scheduleTick()
    }
  }

  fun setMuted(muted: Boolean) {
    wantMuted = muted
    mediaPlayer?.let { applyVolume(it) }
  }

  fun seekToPositionMs(positionMs: Int) {
    if (!isPrepared) return
    isEnded = false
    val clamped = positionMs.coerceIn(0, durationMs.coerceAtLeast(0))
    videoView.seekTo(clamped)
    val playing = try { videoView.isPlaying } catch (_: Throwable) { false }
    emitState(playing = playing, positionMs = clamped, ready = true, ended = false, error = null)
  }

  private fun applyVolume(mp: MediaPlayer) {
    val vol = if (wantMuted) 0f else 1f
    try { mp.setVolume(vol, vol) } catch (_: Throwable) {}
  }

  private fun scheduleTick() {
    stopTick()
    mainHandler.postDelayed(progressTicker, 250L)
  }

  private fun stopTick() {
    mainHandler.removeCallbacks(progressTicker)
  }

  private fun emitState(playing: Boolean, positionMs: Int, ready: Boolean, ended: Boolean, error: String?) {
    val payload = HashMap<String, Any>(6)
    payload["playing"] = playing
    payload["positionMs"] = positionMs.coerceAtLeast(0)
    payload["durationMs"] = durationMs.coerceAtLeast(0)
    payload["ready"] = ready
    payload["ended"] = ended
    if (error != null) payload["error"] = error
    onPlaybackState(payload)
  }

  override fun onDetachedFromWindow() {
    stopTick()
    try { videoView.stopPlayback() } catch (_: Throwable) {}
    mediaPlayer = null
    isPrepared = false
    super.onDetachedFromWindow()
  }
}
