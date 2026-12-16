package expo.modules.g20input

import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.util.Log
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class G20InputModule : Module() {
  private val scheduler = Executors.newSingleThreadScheduledExecutor()
  private val callbackThread = HandlerThread("doso-g20-callbacks", Process.THREAD_PRIORITY_URGENT_DISPLAY).apply {
    isDaemon = true
    start()
  }
  @Volatile private var destroyed = false
  @Volatile private var paused = false
  private val session = G20InputSession(
    now = { SystemClock.elapsedRealtime() },
    schedule = { delay, block ->
      val future = scheduler.schedule({ block() }, delay, TimeUnit.MILLISECONDS)
      InputCancellation { future.cancel(false) }
    },
    sourceFactory = {
      val context = appContext.reactContext ?: throw IllegalStateException("No React context")
      SkydroidG20Source(
        context,
        now = { SystemClock.elapsedRealtime() },
        trace = { event -> Log.i("DOSO_G20_INPUT", event.entries.joinToString(" ") { (key, value) -> "$key=$value" }) },
        callbackLooper = callbackThread.looper,
      )
    },
    emitState = { if (!destroyed) sendEvent("onState", it) },
    emitSample = { if (!destroyed) sendEvent("onSample", it) },
    trace = { event -> Log.i("DOSO_G20_INPUT", event.entries.joinToString(" ") { (key, value) -> "$key=$value" }) }
  )

  override fun definition() = ModuleDefinition {
    Name("DosoG20Input")
    Events("onState", "onSample")

    AsyncFunction("start") { requestId: String ->
      if (destroyed || paused || !isForeground()) {
        session.stop(if (destroyed) "destroyed" else "background") + mapOf("requestId" to requestId)
      } else session.start(requestId)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("observe") { requestId: String ->
      if (destroyed || paused || !isForeground()) {
        session.stop(if (destroyed) "destroyed" else "background") + mapOf("requestId" to requestId)
      } else session.observe(requestId)
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stop") { session.stop() }.runOnQueue(Queues.MAIN)
    Function("getStatus") { session.getStatus() }
    Function("getLatestObservation") { requestId: String ->
      if (destroyed || paused || !isForeground()) null else session.getLatestObservation(requestId)
    }
    Function("isSampleFresh") { generation: Long, sequence: Long ->
      !destroyed && !paused && isForeground() && session.isSampleFresh(generation, sequence)
    }
    Function("checkSampleFreshness") { generation: Long, sequence: Long ->
      if (!destroyed && !paused && isForeground()) session.checkSampleFreshness(generation, sequence) else "stale"
    }
    Function("captureInputFence") {
      if (!destroyed && !paused && isForeground() && session.getStatus()["status"] == "reading"
        && session.getStatus()["configurationReady"] == true)
        SystemClock.elapsedRealtime() else null
    }

    OnActivityEntersForeground {
      paused = false
      if (!destroyed) {
        sendEvent("onState", mapOf("status" to "foreground", "reason" to "foreground"))
      }
    }
    OnActivityEntersBackground {
      paused = true
      session.stop("background")
    }
    OnDestroy {
      destroyed = true
      session.destroy()
      scheduler.shutdownNow()
      callbackThread.quitSafely()
    }
  }

  private fun isForeground(): Boolean {
    val owner = appContext.currentActivity as? LifecycleOwner ?: return false
    return owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
  }
}
