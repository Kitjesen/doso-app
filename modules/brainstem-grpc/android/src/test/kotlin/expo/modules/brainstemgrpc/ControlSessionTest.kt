package expo.modules.brainstemgrpc

import android.os.SystemClock
import io.grpc.CallOptions
import io.grpc.ClientCall
import io.grpc.ManagedChannel
import io.grpc.Metadata
import io.grpc.MethodDescriptor
import io.grpc.Status
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.lang.reflect.InvocationTargetException
import java.io.ByteArrayOutputStream
import java.io.PrintStream

private const val PRINCIPAL = "doso-g20@robot"
private fun capability(id: String, profile: String = "", kind: Long = 1, availability: Long = 2) =
  ControlWireTest.join(ControlWireTest.text(1, id), ControlWireTest.f(2, kind),
    ControlWireTest.f(3, availability), ControlWireTest.text(4, profile))

private class FakeChannel(val expectedPrincipal: String = PRINCIPAL) : ManagedChannel() {
  val requests = ConcurrentLinkedQueue<Pair<String, ByteArray>>()
  val devHeaders = ConcurrentLinkedQueue<String>()
  val rpcHeaders = ConcurrentLinkedQueue<Pair<String, Metadata>>()
  var stopped = false
  var lease = false
  var enabled = true
  var kind = 2
  var transition = 0
  var dampKeepsWalking = false
  var dampSent = false
  var dampSmoothSitPolls = 0
  var dampSmoothSitTransition = 2
  var dampSmoothSitEndKind = 1
  var dampSmoothSitEndEnabled = false
  var profileCurrent = "flat"
  var profileAvailable = listOf("flat")
  var profileCapabilities = emptyList<ByteArray>()
  var profileActiveModeId: String? = null
  var onProfileSwitch: ((ByteArray) -> Unit)? = null
  var rejectSwitchProfileInWalking = false
  var onStandUp: (() -> Unit)? = null
  var owner = 0
  var criticalFault = false
  var gesturesPayload = byteArrayOf()
  var speedMode = 0
  var speedScale = 1.0
  var emitSpeedLimitHeaders = false
  var speedNormalVxMax = 1.0
  var speedHighVxMax = 3.8
  var emitHighVxReverseMax: Double? = null
  var bodyHeightSupported = false
  var bodyHeightCurrent = 0.0
  var bodyHeightTarget = 0.0
  var bodyHeightMin = 0.25
  var bodyHeightMax = 0.50
  var bodyHeightRate = 0.05
  var sequence = 0L
  var wrongAck = false
  var failWalk = false
  var dropWalkReply = false
  var failRelease = false
  var failReleaseCount = 0
  var failStatusCount = 0
  var releaseKeepsLease = false
  var preserveOwnerOnRelease = false
  var disableKeepsWalking = false
  var delayRelease = false
  val releaseEntered = CountDownLatch(1)
  val releaseResume = CountDownLatch(1)
  var delayStatus = false
  var delayProfile = false
  val profileEntered = CountDownLatch(1)
  val releaseProfile = CountDownLatch(1)
  var beforeWalkCall: (() -> Unit)? = null
  var beforeWalkAck: (() -> Unit)? = null
  val statusEntered = CountDownLatch(1)
  val releaseStatus = CountDownLatch(1)
  var delayRecoveryStart = false
  val recoveryStartEntered = CountDownLatch(1)
  val recoveryStartResume = CountDownLatch(1)
  val recoveryStartCancelled = CountDownLatch(1)
  var recoveryHeartbeatCount = 0
  var recoveryPhase = 1
  var recoverySelected = false
  var recoverySessionToken = "rec-fake-tok-99"
  var recoveryOpId = ""
  fun recoveryStatusBytes(includeToken: Boolean = false) = ControlWireTest.join(
    ControlWireTest.f(1, 2),
    ControlWireTest.f(2, recoveryPhase.toLong()),
    if (recoveryOpId.isNotEmpty()) ControlWireTest.text(3, recoveryOpId) else byteArrayOf(),
    if (recoverySelected) ControlWireTest.f(5, 1) else byteArrayOf(),
    if (includeToken && recoverySelected) ControlWireTest.text(6, recoverySessionToken) else byteArrayOf(),
    if (!enabled) ControlWireTest.f(7, 1) else byteArrayOf(),
  )
  fun recoveryActionReplyBytes(decision: Long, phase: Long) = ControlWireTest.join(
    ControlWireTest.text(1, recoveryOpId.ifEmpty { "op-1" }),
    ControlWireTest.f(2, decision),
    ControlWireTest.f(3, phase),
  )
  private fun applyReleaseState() {
    if (!releaseKeepsLease) {
      lease = false
      if (!preserveOwnerOnRelease) owner = 0
    }
  }
  fun state() = ControlWireTest.join(
    ControlWireTest.b(1, ControlWireTest.join(
      ControlWireTest.f(1, kind.toLong()),
      if (transition != 0) ControlWireTest.f(2, transition.toLong()) else byteArrayOf(),
    )),
    ControlWireTest.f(2, if (enabled) 1 else 0), ControlWireTest.f(3, owner.toLong()),
    ControlWireTest.f(4, if (criticalFault) 1 else 0),
    ControlWireTest.f(5, if (lease) 1 else 0), ControlWireTest.f(7, sequence),
    ControlWireTest.text(10, if (lease) expectedPrincipal else ""))
  override fun authority() = "fake-local-only"
  override fun shutdown(): ManagedChannel { stopped = true; return this }
  override fun shutdownNow(): ManagedChannel = shutdown()
  override fun isShutdown() = stopped
  override fun isTerminated() = stopped
  override fun awaitTermination(timeout: Long, unit: TimeUnit) = stopped
  override fun <ReqT : Any?, RespT : Any?> newCall(method: MethodDescriptor<ReqT, RespT>, options: CallOptions): ClientCall<ReqT, RespT> {
    val name = method.bareMethodName!!
    if (name == "WalkChecked") beforeWalkCall?.invoke()
    return object : ClientCall<ReqT, RespT>() {
      lateinit var listener: Listener<RespT>
      var request = byteArrayOf()
      var reqHeaders = Metadata()
      val done = AtomicBoolean(false)
      override fun start(value: Listener<RespT>, headers: Metadata) { listener = value
        reqHeaders = headers
        rpcHeaders.add(name to headers)
        devHeaders.add(headers.get(Metadata.Key.of("x-doso-dev-client", Metadata.ASCII_STRING_MARSHALLER)) ?: "") }
      override fun request(count: Int) {}
      override fun sendMessage(value: ReqT) { request = (value as ByteArray).copyOf() }
      override fun cancel(message: String?, cause: Throwable?) {
        if (name == "Start") recoveryStartCancelled.countDown()
        if (done.compareAndSet(false, true) && ::listener.isInitialized) listener.onClose(Status.CANCELLED, Metadata())
      }
      override fun halfClose() {
        requests.add(name to request)
        if (name == "WalkChecked" && dropWalkReply) return
        if (name == "WalkChecked" && failWalk || name == "ReleaseControl" && (failRelease || failReleaseCount > 0)) {
          if (name == "ReleaseControl" && failReleaseCount > 0) failReleaseCount--
          if (name == "WalkChecked") listener.onHeaders(Metadata())
          if (done.compareAndSet(false, true)) listener.onClose(Status.DEADLINE_EXCEEDED, Metadata())
          return
        }
        if (name == "ReleaseControl" && delayRelease) {
          releaseEntered.countDown()
          Thread {
            releaseResume.await(2, TimeUnit.SECONDS)
            applyReleaseState()
            complete(state())
          }.apply { isDaemon = true }.start()
          return
        }
        if (name == "GetControlStatus" && failStatusCount > 0) {
          failStatusCount--
          if (done.compareAndSet(false, true)) listener.onClose(Status.UNAVAILABLE, Metadata())
          return
        }
        if (name == "GetProfile" && delayProfile) {
          profileEntered.countDown()
          Thread {
            releaseProfile.await(2, TimeUnit.SECONDS)
            val fields = mutableListOf(ControlWireTest.text(1, profileCurrent))
            profileAvailable.forEach { fields.add(ControlWireTest.text(2, it)) }
            profileCapabilities.forEach { fields.add(ControlWireTest.b(5, it)) }
            profileActiveModeId?.let { fields.add(ControlWireTest.text(6, it)) }
            complete(ControlWireTest.join(*fields.toTypedArray()))
          }.apply { isDaemon = true }.start()
          return
        }
        if (name == "GetControlStatus" && delayStatus) {
          statusEntered.countDown()
          Thread {
            releaseStatus.await(2, TimeUnit.SECONDS)
            complete(state())
          }.apply { isDaemon = true }.start()
          return
        }
        if (name == "SwitchProfile" && rejectSwitchProfileInWalking && kind == 3) {
          if (done.compareAndSet(false, true)) listener.onClose(Status.FAILED_PRECONDITION, Metadata())
          return
        }
        if (name == "Start" && delayRecoveryStart) {
          recoveryStartEntered.countDown()
          Thread {
            recoveryStartResume.await(3, TimeUnit.SECONDS)
            complete(recoveryActionReplyBytes(1, 4))
          }.apply { isDaemon = true }.start()
          return
        }
        val response = when (name) {
          "GetStatus" -> recoveryStatusBytes(false)
          "Enter" -> {
            recoverySelected = true
            recoveryPhase = 2
            recoveryOpId = "op-entered"
            recoveryStatusBytes(true)
          }
          "Enable" -> {
            enabled = true
            recoveryPhase = 3
            recoveryStatusBytes(false)
          }
          "Start" -> {
            recoveryPhase = 4
            recoveryActionReplyBytes(1, 4)
          }
          "Cancel" -> {
            if (recoverySelected) {
              enabled = false
              recoveryPhase = 12
            }
            recoveryActionReplyBytes(1, if (recoverySelected) 12 else 1)
          }
          "Exit" -> {
            recoverySelected = false
            recoveryPhase = 1
            recoveryStatusBytes(false)
          }
          "Heartbeat" -> { recoveryHeartbeatCount++; recoveryStatusBytes(false) }
          "GetControlStatus" -> {
            if (dampSent && dampSmoothSitPolls > 0) {
              dampSmoothSitPolls--
              if (dampSmoothSitPolls == 0) {
                kind = dampSmoothSitEndKind
                transition = 0
                enabled = dampSmoothSitEndEnabled
              }
            }
            state()
          }
          "GetProfile", "SwitchProfile" -> {
            if (name == "SwitchProfile") onProfileSwitch?.invoke(request)
            ControlWireTest.join(ControlWireTest.text(1, profileCurrent),
              *profileAvailable.map { ControlWireTest.text(2, it) }.toTypedArray(),
              *profileCapabilities.map { ControlWireTest.b(5, it) }.toTypedArray(),
              profileActiveModeId?.let { ControlWireTest.text(6, it) } ?: byteArrayOf())
          }
          "AcquireControl" -> {
            lease = true; owner = 1; sequence = 0
            ControlWireTest.join(ControlWireTest.f(1, 1), ControlWireTest.text(2, "ephemeral-fixture"),
              ControlWireTest.f(3, 500), ControlWireTest.b(5, state()))
          }
          "WalkChecked" -> {
            if (owner == 2 && !lease) {
              ControlWireTest.join(ControlWireTest.f(1, 0), ControlWireTest.f(2, 2),
                ControlWireTest.f(3, sequence + 1), ControlWireTest.b(4, state()))
            } else {
              sequence++
              ControlWireTest.join(ControlWireTest.f(1, 1), ControlWireTest.f(3, if (wrongAck) sequence + 1 else sequence),
                ControlWireTest.b(4, state()))
            }
          }
          "ReleaseControl" -> {
            applyReleaseState()
            state()
          }
          "Damp" -> {
            dampSent = true
            if (!dampKeepsWalking) {
              if (dampSmoothSitPolls > 0) {
                kind = 4
                transition = dampSmoothSitTransition
              } else {
                kind = 5
                transition = 0
              }
              lease = false
              owner = 0
            }
            byteArrayOf()
          }
          "Enable" -> { enabled = true; byteArrayOf() }
          "Disable" -> {
            enabled = false
            if (!disableKeepsWalking && (kind == 3 || kind == 4)) {
              kind = 5
              lease = false
              owner = 0
            }
            byteArrayOf()
          }
          "StandUp" -> { kind = 4; onStandUp?.invoke(); byteArrayOf() }
          "SitDown" -> { kind = 4; byteArrayOf() }
          "SetZero" -> byteArrayOf()
          "ClearMotorFault" -> { criticalFault = false; byteArrayOf() }
          "PlayGesture" -> { kind = 4; byteArrayOf() }
          "ListGestures" -> gesturesPayload
          "SetSpeedMode" -> {
            speedMode = if (request.contentEquals(ControlWireTest.f(1, 1))) 1 else 0
            reqHeaders.get(Metadata.Key.of("x-doso-speed-scale", Metadata.ASCII_STRING_MARSHALLER))?.toDoubleOrNull()?.let {
              speedScale = it
            }
            byteArrayOf()
          }
          "GetSpeedMode" -> if (speedMode == 1) ControlWireTest.f(1, 1) else byteArrayOf()
          "GetBodyHeightStatus" -> encodeBodyHeightStatus()
          "SetBodyHeight" -> {
            val height = java.nio.ByteBuffer.wrap(request, 1, 8).order(java.nio.ByteOrder.LITTLE_ENDIAN).double
            bodyHeightSupported = true
            bodyHeightCurrent = height
            bodyHeightTarget = height
            encodeBodyHeightStatus()
          }
          else -> throw AssertionError("Unexpected local RPC $name")
        }
        complete(response)
      }
      @Suppress("UNCHECKED_CAST")
      fun complete(response: ByteArray) {
        if (done.compareAndSet(false, true)) {
          if (name == "WalkChecked") beforeWalkAck?.invoke()
          if (emitSpeedLimitHeaders && (name == "SetSpeedMode" || name == "GetSpeedMode")) {
            val baseVx = if (speedMode == 1) speedHighVxMax else speedNormalVxMax
            val hdr = Metadata().apply {
              put(Metadata.Key.of("x-doso-speed-scale", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", speedScale))
              put(Metadata.Key.of("x-doso-normal-vx-max", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", speedNormalVxMax))
              put(Metadata.Key.of("x-doso-high-vx-max", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", speedHighVxMax))
              emitHighVxReverseMax?.let {
                put(Metadata.Key.of("x-doso-high-vx-reverse-max", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", it))
              }
              put(Metadata.Key.of("x-doso-effective-vx-max", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", baseVx * speedScale))
              put(Metadata.Key.of("x-doso-effective-vy-max", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", 1.0 * speedScale))
              put(Metadata.Key.of("x-doso-effective-yaw-max", Metadata.ASCII_STRING_MARSHALLER), String.format(java.util.Locale.US, "%.4f", 1.0 * speedScale))
            }
            listener.onHeaders(hdr)
          }
          listener.onMessage(response as RespT)
          listener.onClose(Status.OK, Metadata())
        }
      }
    }
  }
  fun encodeBodyHeightStatus(): ByteArray {
    fun dbl(field: Int, v: Double): ByteArray = ControlWireTest.join(
      byteArrayOf(((field shl 3) or 1).toByte()),
      java.nio.ByteBuffer.allocate(8).order(java.nio.ByteOrder.LITTLE_ENDIAN).putDouble(v).array()
    )
    return ControlWireTest.join(
      if (bodyHeightSupported) ControlWireTest.f(1, 1) else byteArrayOf(),
      dbl(2, bodyHeightCurrent), dbl(3, bodyHeightTarget),
      dbl(4, bodyHeightMin), dbl(5, bodyHeightMax), dbl(6, bodyHeightRate)
    )
  }
}

private fun expectFailure(code: String, block: () -> Unit) {
  try { block() } catch (error: ControlSession.Failure) {
    check(error.code == code) { "Expected $code, got ${error.code}" }; return
  }
  error("Expected $code")
}

private fun verifyTimeoutDiagnostics() {
  for (source in listOf("latch", "grpc_deadline", "logger_failure")) {
    val channel = FakeChannel()
    val session = ControlSession(channel, PRINCIPAL) { it() }
    val previousError = System.err
    val output = ByteArrayOutputStream()
    try {
      session.acquire()
      channel.dropWalkReply = source == "latch"
      channel.failWalk = source != "latch"
      System.setErr(if (source == "logger_failure") object : PrintStream(output) {
        override fun println(value: String?) { throw IllegalStateException("fixture logger failed") }
      } else PrintStream(output))
      expectFailure("timeout") { session.input(0.0, 0.0, 0.0, SystemClock.elapsedRealtime()) }
      check(channel.requests.any { it.first == "ReleaseControl" }) { "Timeout logging blocked authority cleanup" }
      check(session.status()["leaseActive"] == false)
      if (source != "logger_failure") {
        val line = output.toString("UTF-8").trim()
        val headers = if (source == "latch") "none" else "[0-9]+"
        check(Regex("DOSO_CONTROL_RPC_TIMEOUT method=WalkChecked elapsedMs=[0-9]+ source=$source headersMs=$headers messageMs=none").matches(line)) { "Unexpected timeout diagnostic: $line" }
        check(!line.contains(PRINCIPAL) && !line.contains("ephemeral-fixture"))
      }
    } finally {
      System.setErr(previousError)
      session.close()
    }
  }
  println("PASS: timeout diagnostics distinguish latch/grpc deadlines without leaking data or blocking cleanup")
}

private fun verify50HzWireBoundary() {
  val probe = ControlSession(FakeChannel(), PRINCIPAL) { it() }
  val lastSent = ControlSession::class.java.getDeclaredField("lastWireAt").apply { isAccessible = true }
  val waitForWire = ControlSession::class.java.getDeclaredMethod("waitWireInterval", Boolean::class.javaPrimitiveType).apply { isAccessible = true }
  try {
    // A pre-existing interrupt makes any attempted Thread.sleep fail immediately.
    // Fixed elapsed time proves the boundary without a wall-clock timing assertion.
    SystemClock.setTestElapsedRealtime(10_000L)
    lastSent.setLong(probe, 9_980L)
    Thread.currentThread().interrupt()
    waitForWire.invoke(probe, true)
    check(Thread.interrupted()) { "A command eligible at 20 ms must not wait" }

    lastSent.setLong(probe, 9_981L)
    Thread.currentThread().interrupt()
    val blocked = runCatching { waitForWire.invoke(probe, true) }.exceptionOrNull()
    check(blocked is InvocationTargetException && blocked.cause is InterruptedException) {
      "A command at 19 ms must still be held by the shared motion limiter"
    }
  } finally {
    Thread.interrupted()
    SystemClock.setTestElapsedRealtime(-1L)
    probe.close()
  }
  println("PASS: native motion limiter permits 20 ms and holds 19 ms (50 Hz ceiling)")
}

private fun verifyAckReceiveCooldown() {
  val channel = FakeChannel()
  val session = ControlSession(channel, PRINCIPAL) { it() }
  val lastSent = ControlSession::class.java.getDeclaredField("lastWireAt").apply { isAccessible = true }
  val lastAck = ControlSession::class.java.getDeclaredField("lastWalkAckAt").apply { isAccessible = true }
  val waitForWire = ControlSession::class.java.getDeclaredMethod("waitWireInterval", Boolean::class.javaPrimitiveType).apply { isAccessible = true }
  fun expectWait(afterAck: Boolean) {
    Thread.currentThread().interrupt()
    val blocked = runCatching { waitForWire.invoke(session, afterAck) }.exceptionOrNull()
    check(blocked is InvocationTargetException && blocked.cause is InterruptedException) { "ACK receive cooldown did not hold movement" }
    Thread.interrupted()
  }
  try {
    SystemClock.setTestElapsedRealtime(10_000L)
    channel.beforeWalkAck = { SystemClock.setTestElapsedRealtime(10_080L) }
    session.acquire()
    check(lastAck.getLong(session) == 10_080L) { "Acquire's initial zero ACK must start the same cooldown" }
    // The wire was eligible long ago, but the ACK only just arrived after an 80ms transport delay.
    lastSent.setLong(session, 10_000L)
    expectWait(true)
    SystemClock.setTestElapsedRealtime(10_099L)
    expectWait(true)
    SystemClock.setTestElapsedRealtime(10_100L)
    Thread.currentThread().interrupt()
    waitForWire.invoke(session, true)
    check(Thread.interrupted()) { "ACK age 20ms should be eligible without another sleep" }

    SystemClock.setTestElapsedRealtime(10_080L)
    Thread.currentThread().interrupt()
    waitForWire.invoke(session, false)
    check(Thread.interrupted()) { "Safety cleanup must not acquire a new ACK cooldown" }
    val movementCount = channel.requests.count { it.first == "WalkChecked" }
    session.haltImmediately()
    expectFailure("not_armed") { session.input(.1, 0.0, 0.0, 10_080L) }
    check(channel.requests.count { it.first == "WalkChecked" } == movementCount) { "Cancellation during cooldown must not dispatch movement" }
  } finally {
    Thread.interrupted(); channel.beforeWalkAck = null
    SystemClock.setTestElapsedRealtime(-1L); session.close()
  }
  println("PASS: successful ACK receive cooldown includes initial zero, 80ms ACK, 19/20ms boundary and immediate cancellation/cleanup")
}

private fun verifyOriginalInputDeadline() {
  for (scenario in listOf("source_age", "future", "negative", "dispatch_age", "fresh")) {
    SystemClock.setTestElapsedRealtime(10_140L)
    val channel = FakeChannel()
    val session = ControlSession(channel, PRINCIPAL) { it() }
    try {
      session.acquire()
      val before = channel.requests.size
      val sampledAt = when (scenario) {
        "future" -> 10_200L
        "negative" -> -1L
        "dispatch_age" -> 10_000L
        "fresh" -> 10_020L
        else -> 10_000L
      }
      // A source check at 140 ms does not erase a later 40 ms bridge delay.
      SystemClock.setTestElapsedRealtime(if (scenario == "source_age") 10_180L else 10_140L)
      if (scenario == "dispatch_age") channel.beforeWalkCall = { SystemClock.setTestElapsedRealtime(10_180L) }
      if (scenario == "fresh") {
        session.input(.1, 0.0, 0.0, sampledAt)
        check(channel.requests.size == before + 1)
      } else {
        expectFailure("stale_input") { session.input(.1, 0.0, 0.0, sampledAt) }
        val rejected = ControlWire.walk("ephemeral-fixture", 2, .1, 0.0, 0.0)
        check(channel.requests.drop(before).none { it.first == "WalkChecked" && it.second.contentEquals(rejected) }) {
          "A rejected source sample reached the wire in $scenario"
        }
        check(session.status()["leaseActive"] == false)
      }
    } finally {
      channel.beforeWalkCall = null
      session.close()
      SystemClock.setTestElapsedRealtime(-1L)
    }
  }
  println("PASS: source timestamps survive queues; stale/future/negative and delayed dispatch cannot send movement")
}

private fun verifyCalibrationFaultGestureAndSpeedMode() {
  // SetZero: requires Grounded, motors disabled, and no active lease/yunzhuo/fault.
  val groundedChannel = FakeChannel().apply { kind = 1; enabled = false }
  val zeroSession = ControlSession(groundedChannel, PRINCIPAL) { it() }
  try {
    zeroSession.action("set-zero", null)
    check(groundedChannel.requests.count { it.first == "SetZero" } == 1)
    groundedChannel.enabled = true // Enabled motors reject set-zero
    expectFailure("precondition") { zeroSession.setZero() }
    check(groundedChannel.requests.count { it.first == "SetZero" } == 1)
    groundedChannel.enabled = false
    groundedChannel.kind = 2 // Standing rejects set-zero
    expectFailure("precondition") { zeroSession.setZero() }
    check(groundedChannel.requests.count { it.first == "SetZero" } == 1)
    groundedChannel.lease = true // Remote lease rejects sit-down
    expectFailure("precondition") { zeroSession.action("sit-down", null) }
  } finally { zeroSession.close() }

  // ClearMotorFault: exempts criticalMotorFault and supports clear-all or specific joint IDs.
  val faultChannel = FakeChannel().apply { kind = 1; enabled = false; criticalFault = true }
  val faultSession = ControlSession(faultChannel, PRINCIPAL) { it() }
  try {
    val cleared = faultSession.action("clear-motor-fault", null)
    @Suppress("UNCHECKED_CAST")
    val clearedStatus = cleared["status"] as Map<String, Any>
    check(faultChannel.requests.count { it.first == "ClearMotorFault" } == 1)
    check(faultChannel.requests.last { it.first == "ClearMotorFault" }.second.isEmpty())
    check(clearedStatus["criticalMotorFault"] == false)
    faultSession.clearMotorFault(listOf(0, 5))
    check(faultChannel.requests.last { it.first == "ClearMotorFault" }.second.contentEquals(ControlWire.clearFaultRequest(intArrayOf(0, 5))))
    expectFailure("config") { faultSession.action("clear-motor-fault", "bad") }
    expectFailure("config") { faultSession.clearMotorFault(listOf(16)) }
    faultChannel.owner = 2 // yunzhuo still blocks
    expectFailure("precondition") { faultSession.action("clear-motor-fault", null) }
  } finally { faultSession.close() }

  // Gestures & SpeedMode
  val gestureItem = ControlWireTest.join(ControlWireTest.text(1, "bow"), ControlWireTest.text(2, "鞠躬"), ControlWireTest.f(3, 1800))
  val gestureChannel = FakeChannel().apply {
    kind = 2; enabled = true
    gesturesPayload = ControlWireTest.b(1, gestureItem)
  }
  val gestureSession = ControlSession(gestureChannel, PRINCIPAL) { it() }
  try {
    @Suppress("UNCHECKED_CAST")
    val list = gestureSession.listGestures()["gestures"] as List<Map<String, Any>>
    check(list.size == 1 && list[0]["name"] == "bow" && list[0]["durationMs"] == 1800)
    gestureSession.action("play-gesture", "bow")
    check(gestureChannel.requests.last { it.first == "PlayGesture" }.second.contentEquals(ControlWire.stringRequest("bow")))
    expectFailure("precondition") { gestureSession.action("play-gesture", "bow") } // now kind == 4 (transitioning)
    gestureChannel.kind = 1 // grounded cannot play gesture
    expectFailure("precondition") { gestureSession.playGesture("bow") }
    gestureChannel.kind = 2
    expectFailure("config") { gestureSession.action("play-gesture", "") }
    expectFailure("config") { gestureSession.action("play-gesture", " ") }
    gestureChannel.kind = 2
    check(gestureSession.getSpeedMode()["speedMode"] == "normal")
    check(gestureSession.setSpeedMode("high")["speedMode"] == "high")
    check(gestureSession.getSpeedMode()["speedMode"] == "high")
    expectFailure("config") { gestureSession.setSpeedMode("invalid") }

    // Robot-wide speed scale header round-trip + allowed while YunZhuo owns control
    gestureChannel.emitSpeedLimitHeaders = true
    gestureChannel.owner = 2 // yunzhuo
    gestureChannel.kind = 3 // walking
    val throttled = gestureSession.setSpeedLimit("normal", 0.50)
    check(throttled["speedMode"] == "normal")
    check(throttled["serverScaleSupported"] == true)
    check(kotlin.math.abs((throttled["speedScale"] as Double) - 0.50) < 1e-6)
    check(kotlin.math.abs((throttled["normalVxMax"] as Double) - 1.0) < 1e-6)
    check(kotlin.math.abs((throttled["highVxMax"] as Double) - 3.8) < 1e-6)
    check(kotlin.math.abs((throttled["effectiveVxMax"] as Double) - 0.50) < 1e-6)
    val highHalf = gestureSession.setSpeedLimit("high", 0.50)
    check(highHalf["speedMode"] == "high")
    check(kotlin.math.abs((highHalf["effectiveVxMax"] as Double) - 1.90) < 1e-6)
    val readBack = gestureSession.getSpeedMode()
    check(readBack["speedMode"] == "high" && kotlin.math.abs((readBack["speedScale"] as Double) - 0.50) < 1e-6)
    expectFailure("config") { gestureSession.setSpeedLimit("normal", 0.05) }
    expectFailure("config") { gestureSession.setSpeedLimit("normal", 1.50) }
    expectFailure("config") { gestureSession.setSpeedLimit("normal", Double.NaN) }
  } finally { gestureSession.close() }

  println("PASS: native setZero, clearMotorFault exemption, listGestures/playGesture and speedMode")
}

private fun verifyBodyHeight() {
  // Verify GetBodyHeightStatus & SetBodyHeight are pre-cached in CONTROL_METHODS (zero per-RPC allocations).
  val methodsField = ControlSession::class.java.getDeclaredField("CONTROL_METHODS").apply { isAccessible = true }
  @Suppress("UNCHECKED_CAST")
  val cachedMethods = methodsField.get(null) as Map<String, MethodDescriptor<*, *>>
  check(cachedMethods.containsKey("GetBodyHeightStatus") && cachedMethods.containsKey("SetBodyHeight")) {
    "GetBodyHeightStatus and SetBodyHeight must be pre-cached in CONTROL_METHODS"
  }

  val heightChannel = FakeChannel().apply {
    kind = 2; enabled = true
    profileCurrent = "flat_v1"
    profileAvailable = listOf("flat_v1", "stairs_v1", "single_frame_height_v2")
    profileCapabilities = listOf(
      capability("flat", "flat_v1", kind = 1, availability = 2),
      capability("stairs", "stairs_v1", kind = 1, availability = 2),
      capability("height", "single_frame_height_v2", kind = 3, availability = 2),
      capability("recovery", "", kind = 2, availability = 2),
    )
    profileActiveModeId = "flat"
    onProfileSwitch = { req ->
      if (req.contentEquals(ControlWire.stringRequest("height"))) {
        profileCurrent = "single_frame_height_v2"
        profileActiveModeId = "height"
        bodyHeightSupported = true
        bodyHeightCurrent = 0.375
        bodyHeightTarget = 0.375
      } else if (req.contentEquals(ControlWire.stringRequest("flat"))) {
        profileCurrent = "flat_v1"
        profileActiveModeId = "flat"
        bodyHeightSupported = false
        bodyHeightCurrent = 0.0
        bodyHeightTarget = 0.0
      }
    }
  }
  val session = ControlSession(heightChannel, PRINCIPAL) { it() }
  try {
    // Recovery MUST remain strictly blocked from SwitchProfile.
    expectFailure("precondition") { session.action("switch-profile", "recovery") }
    check(heightChannel.requests.none { it.first == "SwitchProfile" })

    // Body-height mode IS switchable via SwitchProfile.
    val entered = session.action("switch-profile", "height")
    @Suppress("UNCHECKED_CAST") val enteredProfile = entered["profile"] as Map<String, Any>
    check(enteredProfile["activeModeId"] == "height")

    // GetBodyHeightStatus parses advertised fields.
    @Suppress("UNCHECKED_CAST")
    val st0 = session.getBodyHeightStatus()["bodyHeight"] as Map<String, Any>
    check(st0["supported"] == true && Math.abs((st0["currentHeightM"] as Double) - 0.375) < 1e-9
      && Math.abs((st0["minHeightM"] as Double) - 0.25) < 1e-9 && Math.abs((st0["maxHeightM"] as Double) - 0.50) < 1e-9)

    // SetBodyHeight sends encoded BodyHeightCommand and returns status + bodyHeight.
    val setReply = session.setBodyHeight(0.42)
    check(heightChannel.requests.last { it.first == "SetBodyHeight" }.second.contentEquals(ControlWire.bodyHeightCommand(0.42)))
    @Suppress("UNCHECKED_CAST")
    val st1 = setReply["bodyHeight"] as Map<String, Any>
    check(st1["supported"] == true && Math.abs((st1["targetHeightM"] as Double) - 0.42) < 1e-9)

    // Config rejections never hit the wire.
    val beforeInvalid = heightChannel.requests.count { it.first == "SetBodyHeight" }
    expectFailure("config") { session.setBodyHeight(0.0) }
    expectFailure("config") { session.setBodyHeight(Double.NaN) }
    expectFailure("config") { session.setBodyHeight(2.0) }
    check(heightChannel.requests.count { it.first == "SetBodyHeight" } == beforeInvalid)

    // Precondition rejections (yunzhuo, fault, transitioning, remote lease) block SetBodyHeight.
    heightChannel.owner = 2
    expectFailure("precondition") { session.setBodyHeight(0.35) }
    heightChannel.owner = 0; heightChannel.criticalFault = true
    expectFailure("precondition") { session.setBodyHeight(0.35) }
    heightChannel.criticalFault = false; heightChannel.kind = 4
    expectFailure("precondition") { session.setBodyHeight(0.35) }
    heightChannel.kind = 2; heightChannel.lease = true
    expectFailure("precondition") { session.setBodyHeight(0.35) }
    heightChannel.lease = false
    check(heightChannel.requests.count { it.first == "SetBodyHeight" } == beforeInvalid)

    // Switch back to flat locomotion mode cleanly.
    val exited = session.action("switch-profile", "flat")
    @Suppress("UNCHECKED_CAST") val exitedProfile = exited["profile"] as Map<String, Any>
    check(exitedProfile["activeModeId"] == "flat")

    // Own active lease + stationary Walking switches into height cleanly (auto-releases own lease first).
    heightChannel.kind = 3 // Walking
    session.acquire()
    val enteredFromWalk = session.action("switch-profile", "height")
    @Suppress("UNCHECKED_CAST") val enteredWalkProfile = enteredFromWalk["profile"] as Map<String, Any>
    check(enteredWalkProfile["activeModeId"] == "height")
    check(enteredFromWalk["leaseActive"] == false)

    // Own active lease in height mode allows SetBodyHeight directly (auto-releases own lease first).
    session.acquire()
    val heightAfterWalk = session.setBodyHeight(0.30)
    @Suppress("UNCHECKED_CAST") val stAfterWalk = heightAfterWalk["bodyHeight"] as Map<String, Any>
    check(Math.abs((stAfterWalk["targetHeightM"] as Double) - 0.30) < 1e-9)

    // Modern brainstem low-height exit: SwitchProfile returns old activeModeId while entering Transitioning to rise first.
    val savedOnSwitch = heightChannel.onProfileSwitch
    heightChannel.kind = 2
    heightChannel.onProfileSwitch = { _ ->
      heightChannel.kind = 4 // Transitioning (rising to standard standing height before flipping activeModeId)
    }
    val asyncExit = session.action("switch-profile", "flat")
    @Suppress("UNCHECKED_CAST") val asyncStatus = asyncExit["status"] as Map<String, Any>
    check(asyncStatus["fsmKind"] == "transitioning")
    heightChannel.onProfileSwitch = savedOnSwitch

    // Legacy server fallback: if SwitchProfile rejects Walking with FAILED_PRECONDITION, recover via StandUp -> Standing -> SwitchProfile.
    heightChannel.kind = 3
    heightChannel.profileCurrent = "single_frame_height_v2"
    heightChannel.profileActiveModeId = "height"
    heightChannel.rejectSwitchProfileInWalking = true
    heightChannel.onStandUp = { heightChannel.kind = 2 }
    val standBefore = heightChannel.requests.count { it.first == "StandUp" }
    val recoveredExit = session.action("switch-profile", "flat")
    @Suppress("UNCHECKED_CAST") val recoveredProfile = recoveredExit["profile"] as Map<String, Any>
    check(recoveredProfile["activeModeId"] == "flat")
    check(heightChannel.requests.count { it.first == "StandUp" } == standBefore + 1)
    heightChannel.rejectSwitchProfileInWalking = false
    heightChannel.onStandUp = null

    // Unavailable body-height capability is rejected.
    heightChannel.profileCapabilities = listOf(
      capability("flat", "flat_v1", kind = 1, availability = 2),
      capability("height", "single_frame_height_v2", kind = 3, availability = 1),
    )
    expectFailure("precondition") { session.action("switch-profile", "height") }
  } finally {
    session.close()
  }
  println("PASS: native body-height switch, get/set and recovery block")
}

private fun verifyYunzhuoPreemptionYieldsCleanly() {
  val channel = FakeChannel().apply { kind = 2; enabled = true }
  val session = ControlSession(channel, PRINCIPAL) { it() }
  try {
    session.acquire()
    // Simulate YunZhuo RF stick preempting the robot arbiter mid-session.
    channel.lease = false
    channel.owner = 2
    expectFailure("preempted") { session.input(0.0, 0.0, 0.0, SystemClock.elapsedRealtime()) }
    // Local lease retired cleanly without sending redundant ReleaseControl or breaking the channel.
    check(channel.requests.none { it.first == "ReleaseControl" }) { "Preemption must not send redundant ReleaseControl" }
    val statusWhileYunzhuo = session.status()
    check(statusWhileYunzhuo["leaseActive"] == false)
    check((statusWhileYunzhuo["status"] as Map<*, *>)["owner"] == "yunzhuo")
    // Trying to acquire while YunZhuo still owns returns preempted (non-fatal) without closing.
    expectFailure("preempted") { session.acquire() }
    // 350ms later YunZhuo releases -> same open session immediately re-acquires and drives!
    channel.owner = 0
    val reacquired = session.acquire()
    check(reacquired["leaseActive"] == true && reacquired["sequence"] == 1L)
    val driven = session.input(0.3, 0.0, 0.0, SystemClock.elapsedRealtime())
    check(driven["sequence"] == 2L)
  } finally {
    session.close()
  }
  println("PASS: YunZhuo preemption yields local lease cleanly without disconnecting")
}

private fun verifyIdleStatusTransientGlitchRetry() {
  val channel = FakeChannel().apply { kind = 2; enabled = true }
  val session = ControlSession(channel, PRINCIPAL) { it() }
  try {
    // Initial handshake status also absorbs a single transient UNAVAILABLE after Wi-Fi/DHCP bring-up.
    channel.failStatusCount = 1
    val initialRecovered = session.initialStatus()
    check((initialRecovered["status"] as Map<*, *>)["fsmKind"] == "standing")
    check(channel.requests.count { it.first == "GetControlStatus" } == 2) {
      "initialStatus must retry once on transient unavailable"
    }
    // Single transient UNAVAILABLE while idle retries once and keeps the channel alive.
    channel.failStatusCount = 1
    val beforeSingle = channel.requests.count { it.first == "GetControlStatus" }
    val recovered = session.status()
    check((recovered["status"] as Map<*, *>)["fsmKind"] == "standing")
    check(channel.requests.count { it.first == "GetControlStatus" } == beforeSingle + 2) {
      "Idle status must retry once on transient unavailable"
    }
    // Two consecutive UNAVAILABLE responses recover cleanly on attempt 3 while idle.
    channel.failStatusCount = 2
    val beforeDouble = channel.requests.count { it.first == "GetControlStatus" }
    val recoveredDouble = session.status()
    check((recoveredDouble["status"] as Map<*, *>)["fsmKind"] == "standing")
    check(channel.requests.count { it.first == "GetControlStatus" } == beforeDouble + 3)
    // Three consecutive UNAVAILABLE responses still fail cleanly after two retries.
    channel.failStatusCount = 3
    val beforeTriple = channel.requests.count { it.first == "GetControlStatus" }
    expectFailure("unavailable") { session.status() }
    check(channel.requests.count { it.first == "GetControlStatus" } == beforeTriple + 3)
    // While armed, GetControlStatus must NEVER retry — fail closed immediately.
    session.acquire()
    channel.failStatusCount = 1
    val beforeArmed = channel.requests.count { it.first == "GetControlStatus" }
    expectFailure("unavailable") { session.status() }
    check(channel.requests.count { it.first == "GetControlStatus" } == beforeArmed + 1) {
      "Armed status read must fail immediately without retry"
    }
  } finally {
    session.close()
  }
  println("PASS: idle status absorbs a single transient unavailable while armed status fails closed")
}

fun main() {
  val catalogChannel = FakeChannel()
  val catalog = ControlSession(catalogChannel, PRINCIPAL) { it() }
  try {
    check((catalog.initialStatus()["profile"] as Map<*, *>)["current"] == "flat")
    catalogChannel.profileCurrent = "stairs"
    catalogChannel.profileAvailable = listOf("flat", "stairs")
    val stamp = ControlSession::class.java.getDeclaredField("profileReadAt").apply { isAccessible = true }
    stamp.set(catalog, SystemClock.elapsedRealtime() - 2001L)
    check((catalog.status()["profile"] as Map<*, *>)["current"] == "stairs")
    catalog.acquire()
    val before = catalogChannel.requests.count { it.first == "GetProfile" }
    stamp.set(catalog, SystemClock.elapsedRealtime() - 2001L)
    catalog.status()
    check(catalogChannel.requests.count { it.first == "GetProfile" } == before)
    catalog.input(1.0, -1.0, 1.0, SystemClock.elapsedRealtime())
    try { catalog.input(3.01, 0.0, 0.0, SystemClock.elapsedRealtime()); error("Protocol bound accepted") }
    catch (failure: ControlSession.Failure) { check(failure.code == "config") }
  } finally { catalog.close() }
  println("PASS: fresh idle catalog, no profile RPC while armed, deployed velocity range")
  verifyTimeoutDiagnostics()
  verifyOriginalInputDeadline()
  verify50HzWireBoundary()
  verifyAckReceiveCooldown()
  verifyCalibrationFaultGestureAndSpeedMode()
  verifyBodyHeight()
  verifyYunzhuoPreemptionYieldsCleanly()
  verifyIdleStatusTransientGlitchRetry()
  val channel = FakeChannel()
  val cleanup = ConcurrentLinkedQueue<() -> Unit>()
  val session = ControlSession(channel, PRINCIPAL) { cleanup.add(it) }
  try {
    check(session.initialStatus()["principalVerified"] == false)
    val acquired = session.acquire()
    check(acquired["leaseActive"] == true && acquired["sequence"] == 1L && acquired["principalVerified"] == true)
    check(channel.requests.map { it.first } == listOf("GetControlStatus", "GetProfile", "GetControlStatus", "AcquireControl", "WalkChecked"))
    Thread.sleep(230)
    check(cleanup.isEmpty()) { "Initial neutral lease must not be treated as stale held movement" }
    channel.lease = false; channel.owner = 0
    check(session.status()["leaseActive"] == false)
    session.acquire() // Expiry does not auto-reacquire, but permits a new explicit request.
    session.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime())
    Thread.sleep(230)
    check(cleanup.size == 1) { "Active motion watchdog did not retire authority" }
    expectFailure("not_armed") { session.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime()) }
    cleanup.poll()!!.invoke()
    check(channel.requests.last().first == "ReleaseControl")
    check(!channel.lease)
    val stopped = session.status()
    check(stopped["leaseActive"] == false)
    session.acquire()
    val count = channel.requests.count { it.first == "WalkChecked" }
    expectFailure("stale_input") { session.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime() - 200) }
    check(channel.requests.count { it.first == "WalkChecked" } == count + 1) // one known neutral cleanup
    session.acquire()
    channel.wrongAck = true
    val before = channel.requests.count { it.first == "WalkChecked" }
    expectFailure("command_rejected") { session.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime()) }
    check(channel.requests.count { it.first == "WalkChecked" } == before + 1) { "Uncertain ACK must not guess another sequence" }
    check(channel.requests.last().first == "ReleaseControl")
  } finally { session.close() }

  val interrupted = FakeChannel().apply { delayStatus = true }
  val other = ControlSession(interrupted, PRINCIPAL) { it() }
  var result: Throwable? = null
  val thread = Thread { try { other.action("enable", null) } catch (error: Throwable) { result = error } }
  thread.start()
  check(interrupted.statusEntered.await(1, TimeUnit.SECONDS))
  other.haltImmediately()
  interrupted.releaseStatus.countDown()
  thread.join(1500)
  check(!thread.isAlive)
  check(result is ControlSession.Failure)
  check(interrupted.requests.none { it.first == "Enable" }) { "Cancelled status read dispatched actuator action" }
  other.close()

  val transition = FakeChannel().apply { kind = 1 }
  val posture = ControlSession(transition, PRINCIPAL) { it() }
  try {
    val actual = posture.action("stand-up", null)["status"] as Map<*, *>
    check(actual["fsmKind"] == "transitioning") { "Dispatch ACK must not claim terminal standing" }
    expectFailure("precondition") { posture.acquire() }
  } finally { posture.close() }

  val walkingChannel = FakeChannel().apply { kind = 3 }
  val walkingSession = ControlSession(walkingChannel, PRINCIPAL) { it() }
  try {
    walkingSession.acquire()
    walkingSession.interrupt()
    walkingSession.status()
    check(walkingChannel.requests.none { it.first == "StandUp" }) { "Release must not stand automatically" }
    walkingSession.action("stand-up", null)
    check(walkingChannel.requests.count { it.first == "StandUp" } == 1)
    val methods = walkingChannel.requests.map { it.first }
    check(methods.indexOf("ReleaseControl") < methods.indexOf("StandUp"))
  } finally { walkingSession.close() }

  val leasedWalking = FakeChannel().apply { kind = 3; lease = true; owner = 1 }
  val unownedWalking = ControlSession(leasedWalking, PRINCIPAL) { it() }
  try {
    expectFailure("precondition") { unownedWalking.action("stand-up", null) }
    check(leasedWalking.requests.none { it.first == "StandUp" })
  } finally { unownedWalking.close() }

  // Capture as the bridge enqueues, cancel before the worker starts, then run
  // the old queued work. This window was absent from the in-flight RPC test.
  val queuedChannel = FakeChannel()
  val queuedSession = ControlSession(queuedChannel, PRINCIPAL) { it() }
  try {
    val ticket = queuedSession.captureEpoch()
    val oldAction = { queuedSession.action("enable", null, ticket) }
    val oldAcquire = { queuedSession.acquire(ticket) }
    queuedSession.haltImmediately()
    expectFailure("cancelled") { oldAction() }
    expectFailure("cancelled") { oldAcquire() }
    expectFailure("cancelled") { queuedSession.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime(), ticket) }
    check(queuedChannel.requests.isEmpty()) { "Cancelled queued work reached the wire" }
    queuedSession.interrupt()
    queuedSession.action("enable", null)
    check(queuedChannel.requests.count { it.first == "Enable" } == 1) { "A fresh explicit intent remains usable" }
  } finally { queuedSession.close() }

  for (keepLease in listOf(false, true)) {
    val failedChannel = FakeChannel()
    val failedStop = ControlSession(failedChannel, PRINCIPAL) { it() }
    try {
      failedStop.acquire()
      failedChannel.failWalk = !keepLease
      failedChannel.failRelease = !keepLease
      failedChannel.releaseKeepsLease = keepLease
      expectFailure("stop_unconfirmed") { failedStop.interrupt() }
      check(failedStop.status()["leaseActive"] == false) { "Remote uncertainty must not retain local authority" }
      expectFailure("not_armed") { failedStop.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime()) }
      expectFailure("stop_unconfirmed") { failedStop.interrupt() } // No token is not a confirmed release.
    } finally { failedStop.close() }
  }

  val failedPreconditionChannel = FakeChannel()
  val failedPrecondition = ControlSession(failedPreconditionChannel, PRINCIPAL) { it() }
  try {
    failedPrecondition.acquire()
    failedPreconditionChannel.failWalk = true; failedPreconditionChannel.failRelease = true
    expectFailure("stop_unconfirmed") { failedPrecondition.action("disable", null) }
    check(failedPreconditionChannel.requests.none { it.first == "Disable" }) { "Unconfirmed stop continued into an actuator write" }
  } finally { failedPrecondition.close() }
  for ((kind, enabled) in listOf(0 to false, 4 to true)) {
    val unsafe = FakeChannel().apply { this.kind = kind; this.enabled = enabled }
    val guarded = ControlSession(unsafe, PRINCIPAL) { it() }
    try {
      expectFailure("precondition") { guarded.action("switch-profile", "flat") }
      check(unsafe.requests.none { it.first == "SwitchProfile" || it.first == "GetProfile" })
    } finally { guarded.close() }
  }
  // Remote gRPC lease still blocks switch-profile in Walking.
  val remoteWalk = FakeChannel().apply { kind = 3; enabled = true; lease = true; owner = 1 }
  val remoteWalkSession = ControlSession(remoteWalk, PRINCIPAL) { it() }
  try {
    expectFailure("precondition") { remoteWalkSession.action("switch-profile", "flat") }
    check(remoteWalk.requests.none { it.first == "SwitchProfile" || it.first == "GetProfile" })
  } finally { remoteWalkSession.close() }
  for ((safeKind, safeEnabled) in listOf(1 to false, 1 to true, 2 to false, 2 to true)) {
    val safe = FakeChannel().apply { kind = safeKind; enabled = safeEnabled }
    val profile = ControlSession(safe, PRINCIPAL) { it() }
    try {
      profile.action("switch-profile", "flat")
      check(safe.requests.count { it.first == "SwitchProfile" } == 1)
      check(safe.requests.none { it.first in listOf("StandUp", "WalkChecked", "AcquireControl") })
    } finally { profile.close() }
  }
  val slots = FakeChannel().apply {
    kind = 2; enabled = true
    profileCurrent = "cts_v39_61128"
    profileAvailable = listOf("w5_89999", "cts_v39_61128")
    profileCapabilities = listOf(capability("recovery", kind = 2))
  }
  val slotSession = ControlSession(slots, PRINCIPAL) { it() }
  try {
    expectFailure("precondition") { slotSession.action("switch-profile", "stairs") }
    slotSession.action("switch-profile", "cts_v39_61128")
    check(slots.requests.single { it.first == "SwitchProfile" }.second.contentEquals(ControlWire.stringRequest("cts_v39_61128")))
    expectFailure("invalid_response") { slotSession.action("switch-profile", "w5_89999") }
    check(slots.requests.none { it.first in listOf("Enable", "Disable", "StandUp", "SitDown", "WalkChecked", "AcquireControl") })
  } finally { slotSession.close() }
  for ((flatModel, stairsModel) in listOf("w5_89999" to "cts_v39_61128", "replacement_flat" to "replacement_stairs")) {
    val modern = FakeChannel().apply {
      profileCurrent = flatModel
      profileAvailable = listOf(flatModel, stairsModel, "platform_model")
      profileCapabilities = listOf(capability("flat", flatModel), capability("stairs", stairsModel),
        capability("high_platform", "platform_model"), capability("recovery", kind = 2))
      profileActiveModeId = "flat"
    }
    val modernSession = ControlSession(modern, PRINCIPAL) { it() }
    try {
      expectFailure("precondition") { modernSession.action("switch-profile", stairsModel) }
      for ((slot, model) in listOf("stairs" to stairsModel, "high_platform" to "platform_model", "flat" to flatModel)) {
        modern.onProfileSwitch = { request ->
          check(request.contentEquals(ControlWire.stringRequest(slot))) { "Slot was translated to a model name" }
          modern.profileCurrent = model
          modern.profileActiveModeId = slot
        }
        val result = modernSession.action("switch-profile", slot)
        @Suppress("UNCHECKED_CAST") val selected = result["profile"] as Map<String, Any>
        check(selected["activeModeId"] == slot && selected["current"] == model)
      }
      check(modern.requests.count { it.first == "SwitchProfile" } == 3)
      check(modern.requests.none { it.first in listOf("Enable", "Disable", "StandUp", "SitDown", "WalkChecked", "AcquireControl") })
    } finally { modernSession.close() }
  }
  val invalidSlotCapabilities = listOf(
    listOf(capability("flat", "w5"), capability("stairs", "cts", availability = 1)),
    listOf(capability("flat", "w5"), capability("stairs", "cts", availability = 0)),
    listOf(capability("flat", "w5"), capability("stairs", kind = 2)),
    listOf(capability("flat", "w5"), capability("stairs", kind = 0)),
    listOf(capability("flat", "w5")),
    listOf(capability("flat", "w5"), capability("stairs", "cts"), capability("stairs", "other")),
    listOf(capability("flat", "w5"), capability("stairs", "cts"), capability("stairs", kind = 2)),
  )
  for (capabilities in invalidSlotCapabilities) {
    val invalid = FakeChannel().apply {
      profileAvailable = listOf("stairs") // A modern catalog cannot bypass capability checks through this legacy field.
      profileCapabilities = capabilities
    }
    val invalidSession = ControlSession(invalid, PRINCIPAL) { it() }
    try {
      expectFailure("precondition") { invalidSession.action("switch-profile", "stairs") }
      check(invalid.requests.none { it.first == "SwitchProfile" })
    } finally { invalidSession.close() }
  }
  for (wrongActive in listOf(null, "flat", "recovery")) {
    val unconfirmed = FakeChannel().apply {
      profileCurrent = "cts_model"
      profileAvailable = listOf("cts_model")
      profileCapabilities = listOf(capability("stairs", "cts_model"))
      profileActiveModeId = wrongActive
    }
    val unconfirmedSession = ControlSession(unconfirmed, PRINCIPAL) { it() }
    try {
      expectFailure("action_failed") { unconfirmedSession.action("switch-profile", "stairs") }
      check(unconfirmed.requests.count { it.first == "SwitchProfile" } == 1)
      check(unconfirmed.requests.none { it.first in listOf("Enable", "Disable", "StandUp", "SitDown", "WalkChecked", "AcquireControl") })
    } finally { unconfirmedSession.close() }
  }
  val lanPrincipal = "lan-" + "a".repeat(32) + "@dev"
  val lanChannel = FakeChannel(lanPrincipal)
  val lan = ControlSession(lanChannel, lanPrincipal, true) { it() }
  try {
    check(lan.initialStatus()["principalVerified"] == false)
    check(lanChannel.requests.none { it.first in listOf("Enable", "AcquireControl", "WalkChecked") })
    val acquired = lan.acquire()
    check(acquired["leaseOwnerMatched"] == true && acquired["principalVerified"] == false)
    check(lanChannel.requests.single { it.first == "AcquireControl" }.second.contentEquals(ControlWire.stringRequest(lanPrincipal)))
    check(lan.input(.1, 0.0, 0.0, SystemClock.elapsedRealtime())["principalVerified"] == false)
    lan.interrupt()
    check(lanChannel.devHeaders.all { it == lanPrincipal })
    check(lanChannel.requests.any { it.first == "ReleaseControl" })
  } finally { lan.close() }

  // Regression: a single transient ReleaseControl timeout retries once and confirms instead of falsely latching stop_unconfirmed.
  val transientReleaseChannel = FakeChannel()
  val transientReleaseSession = ControlSession(transientReleaseChannel, PRINCIPAL) { it() }
  try {
    transientReleaseSession.acquire()
    transientReleaseChannel.failReleaseCount = 1
    val confirmed = transientReleaseSession.interrupt()
    check(confirmed["leaseActive"] == false) { "Single transient ReleaseControl failure should retry and confirm" }
    check(transientReleaseChannel.requests.count { it.first == "ReleaseControl" } == 2)
  } finally { transientReleaseSession.close() }

  // Regression: concurrent haltImmediately() while ReleaseControl is in flight must NOT cancel ReleaseControl into false stop_unconfirmed.
  val concurrentHaltChannel = FakeChannel()
  val concurrentHaltSession = ControlSession(concurrentHaltChannel, PRINCIPAL) { it() }
  try {
    concurrentHaltSession.acquire()
    concurrentHaltChannel.delayRelease = true
    var interruptError: Throwable? = null
    val worker = Thread {
      try { concurrentHaltSession.interrupt() } catch (t: Throwable) { interruptError = t }
    }
    worker.start()
    check(concurrentHaltChannel.releaseEntered.await(2, TimeUnit.SECONDS))
    concurrentHaltSession.haltImmediately()
    concurrentHaltChannel.releaseResume.countDown()
    worker.join(2_000)
    check(interruptError == null) { "Concurrent haltImmediately sabotaged in-flight ReleaseControl: $interruptError" }
    check(concurrentHaltSession.status()["leaseActive"] == false)
  } finally { concurrentHaltSession.close() }

  // Explicit emergencyStop stops external controllers (LingTu/AskMe/YunZhuo) even when App holds no lease.
  val externalChannel = FakeChannel().apply { kind = 3; enabled = true; owner = 1; lease = true }
  val externalSession = ControlSession(externalChannel, PRINCIPAL) { it() }
  try {
    externalChannel.requests.clear()
    externalSession.emergencyStop()
    check(externalChannel.requests.any { it.first == "Damp" || it.first == "Disable" }) {
      "emergencyStop must halt external controller when App holds no lease"
    }
  } finally { externalSession.close() }

  // P0-01: Brainstem Damp unconditionally preempts YunZhuo (unlike Disable, which ControlArbiter rejects).
  val yzChannel = FakeChannel().apply { kind = 3; enabled = true; owner = 2; lease = false }
  val yzSession = ControlSession(yzChannel, PRINCIPAL) { it() }
  try {
    yzChannel.requests.clear()
    yzSession.emergencyStop()
    check(yzChannel.requests.any { it.first == "Damp" } && yzChannel.requests.none { it.first == "Disable" }) {
      "P0-01: emergencyStop must always call Damp first even when YunZhuo owns arbiter"
    }
  } finally { yzSession.close() }

  // P0-01: Smooth sit-down after Damp (transitioning + sit_down -> grounded + disabled, owner=none)
  // must poll GetControlStatus until settled instead of falsely latching stop_unconfirmed.
  val smoothSitChannel = FakeChannel().apply {
    kind = 2; enabled = true; owner = 2; lease = false
    dampSmoothSitPolls = 4 // 3 transitioning/sit_down reads, 4th read is grounded + disabled
    dampSmoothSitTransition = 2
    dampSmoothSitEndKind = 1
    dampSmoothSitEndEnabled = false
  }
  val smoothSitSession = ControlSession(smoothSitChannel, PRINCIPAL) { it() }
  try {
    smoothSitChannel.requests.clear()
    val stopRes = smoothSitSession.emergencyStop()
    @Suppress("UNCHECKED_CAST") val stopSt = stopRes["status"] as Map<String, Any>
    check(stopSt["fsmKind"] == "grounded" && stopSt["motorOutputEnabled"] == false && stopSt["owner"] == "none") {
      "P0-01: smooth sit-down must wait until grounded+disabled+owner=none: $stopRes"
    }
    check(smoothSitChannel.requests.count { it.first == "GetControlStatus" } == 5) {
      "P0-01: expected 1 pre-stop + 4 post-Damp GetControlStatus polls: ${smoothSitChannel.requests.map { it.first }}"
    }
    check(smoothSitChannel.requests.any { it.first == "Damp" } && smoothSitChannel.requests.none { it.first == "Disable" })
    // Session must remain usable (not stuck in stopping=true) after confirmed smooth sit-down.
    smoothSitChannel.kind = 2; smoothSitChannel.enabled = true
    smoothSitSession.acquire()
    smoothSitSession.interrupt()
  } finally { smoothSitSession.close() }

  // P0-02 & P0-03: highVxReverseMax passthrough + x-control-token / x-client-id on held-lease write RPCs (mTLS & LAN).
  val tokenKey = Metadata.Key.of("x-control-token", Metadata.ASCII_STRING_MARSHALLER)
  val clientIdKey = Metadata.Key.of("x-client-id", Metadata.ASCII_STRING_MARSHALLER)
  val devClientKey = Metadata.Key.of("x-doso-dev-client", Metadata.ASCII_STRING_MARSHALLER)
  for (lanMode in listOf(false, true)) {
    val hdrChannel = FakeChannel().apply {
      kind = 3; enabled = true
      emitSpeedLimitHeaders = true
      emitHighVxReverseMax = 2.0
    }
    val hdrSession = ControlSession(hdrChannel, PRINCIPAL, lanDev = lanMode) { it() }
    try {
      val initialMode = hdrSession.getSpeedMode()
      check(kotlin.math.abs((initialMode["highVxReverseMax"] as Double) - 2.0) < 1e-6) {
        "P0-02: getSpeedMode must forward x-doso-high-vx-reverse-max"
      }
      // Unleased SetSpeedMode must NOT attach x-control-token.
      hdrChannel.rpcHeaders.clear()
      hdrSession.setSpeedLimit("high", 0.5)
      val unleasedHeaders = hdrChannel.rpcHeaders.last { it.first == "SetSpeedMode" }.second
      check(unleasedHeaders.get(tokenKey) == null) {
        "P0-03: unleased SetSpeedMode must not attach x-control-token"
      }
      // Held-lease same-mode SetSpeedMode MUST attach x-control-token and x-client-id in both mTLS and LAN modes.
      hdrSession.acquire()
      hdrChannel.rpcHeaders.clear()
      val scaled = hdrSession.setSpeedLimit("high", 0.75)
      check(kotlin.math.abs((scaled["highVxReverseMax"] as Double) - 2.0) < 1e-6) {
        "P0-02: setSpeedLimit must forward x-doso-high-vx-reverse-max"
      }
      val speedHeaders = hdrChannel.rpcHeaders.last { it.first == "SetSpeedMode" }.second
      check(speedHeaders.get(tokenKey) == "ephemeral-fixture") {
        "P0-03 (lanDev=$lanMode): held-lease SetSpeedMode must attach x-control-token"
      }
      check(speedHeaders.get(clientIdKey) == PRINCIPAL) {
        "P0-03 (lanDev=$lanMode): held-lease SetSpeedMode must attach x-client-id"
      }
      if (lanMode) {
        check(speedHeaders.get(devClientKey) == PRINCIPAL) {
          "P0-03 (lanDev=true): held-lease SetSpeedMode must keep x-doso-dev-client"
        }
      }
      val readHeaders = hdrChannel.rpcHeaders.last { it.first == "GetControlStatus" }.second
      check(readHeaders.get(tokenKey) == null) {
        "P0-03: read-only GetControlStatus should not attach x-control-token"
      }
    } finally { hdrSession.close() }
  }

  // Idle grounded robot with motors disabled should not trigger spurious Disable/Damp RPCs.
  val idleChannel = FakeChannel().apply { kind = 1; enabled = false; owner = 0; lease = false }
  val idleSession = ControlSession(idleChannel, PRINCIPAL) { it() }
  try {
    idleChannel.requests.clear()
    idleSession.emergencyStop()
    check(idleChannel.requests.none { it.first == "Disable" || it.first == "Damp" })
  } finally { idleSession.close() }

  // ControlStatus with damping FSM kind (5) must parse cleanly and block conflicting posture actions while permitting disable.
  val dampChannel = FakeChannel().apply { kind = 5; enabled = true; owner = 0; lease = false }
  val dampSession = ControlSession(dampChannel, PRINCIPAL) { it() }
  try {
    check(dampSession.status()["status"].let { (it as Map<*, *>)["fsmKind"] == "damping" })
    expectFailure("precondition") { dampSession.action("stand-up", null) }
    expectFailure("precondition") { dampSession.action("sit-down", null) }
    expectFailure("precondition") { dampSession.action("switch-profile", "flat") }
    expectFailure("precondition") { dampSession.acquire() }
    dampSession.action("disable", null)
    check(dampChannel.requests.any { it.first == "Disable" })
  } finally { dampSession.close() }

  // Regression: server lease revocation / YunZhuo takeover during status() disarms locally WITHOUT bumping cancellationEpoch.
  val preemptChannel = FakeChannel()
  val preemptSession = ControlSession(preemptChannel, PRINCIPAL) { it() }
  val epochField = ControlSession::class.java.getDeclaredField("cancellationEpoch").apply { isAccessible = true }
  try {
    preemptSession.acquire()
    val epochBefore = (epochField.get(preemptSession) as java.util.concurrent.atomic.AtomicLong).get()
    preemptChannel.lease = false
    preemptChannel.owner = 2
    val afterPreempt = preemptSession.status()
    check(afterPreempt["leaseActive"] == false) { "Preempted status() must clear local leaseActive" }
    val epochAfter = (epochField.get(preemptSession) as java.util.concurrent.atomic.AtomicLong).get()
    check(epochAfter == epochBefore) {
      "status() lease preemption must not bump cancellationEpoch and abort BrainstemGrpcModule.runControl"
    }
    // Subsequent read-only status calls continue working cleanly without reconnecting the session.
    check(preemptSession.status()["leaseActive"] == false)
  } finally { preemptSession.close() }

  // Regression P0-A: emergencyStop without local lease when GetControlStatus times out MUST attempt Damp
  // (never blind Disable) and throw stop_unconfirmed if post-stop status cannot be confirmed.
  val unconfirmedChannel = FakeChannel().apply { kind = 3; enabled = true; owner = 1; lease = true; failStatusCount = 10 }
  val unconfirmedSession = ControlSession(unconfirmedChannel, PRINCIPAL) { it() }
  try {
    unconfirmedChannel.requests.clear()
    expectFailure("stop_unconfirmed") { unconfirmedSession.emergencyStop() }
    check(unconfirmedChannel.requests.any { it.first == "Damp" }) {
      "emergencyStop must attempt safe soft-stop Damp when pre-stop GetControlStatus fails"
    }
    check(unconfirmedChannel.requests.none { it.first == "Disable" }) {
      "emergencyStop must not blindly Disable when robot posture/status is unknown"
    }
  } finally { unconfirmedSession.close() }

  // Regression P0-B: haltImmediately cancels a transient readControlStatus retry backoff before firing a second RPC.
  val retryAbortChannel = FakeChannel().apply { failStatusCount = 1 }
  val retryAbortSession = ControlSession(retryAbortChannel, PRINCIPAL) { it() }
  try {
    retryAbortChannel.requests.clear()
    val retryDone = CountDownLatch(1)
    var retryError: Throwable? = null
    val statusThread = Thread {
      try {
        retryAbortSession.status()
      } catch (t: Throwable) {
        retryError = t
      } finally {
        retryDone.countDown()
      }
    }
    statusThread.start()
    Thread.sleep(30)
    retryAbortSession.haltImmediately()
    check(retryDone.await(2, TimeUnit.SECONDS))
    check((retryError as? ControlSession.Failure)?.code == "cancelled") {
      "haltImmediately during status backoff must abort retry with cancelled, got: $retryError"
    }
    check(retryAbortChannel.requests.count { it.first == "GetControlStatus" } == 1) {
      "readControlStatus must not fire a second GetControlStatus RPC after haltImmediately"
    }
  } finally { retryAbortSession.close() }

  // Regression: 2 consecutive transient GetControlStatus failures recover cleanly on attempt 3 while idle,
  // and 2 consecutive transient ReleaseControl timeouts recover cleanly on attempt 3 without false stop_unconfirmed.
  val doubleFadeChannel = FakeChannel().apply { failStatusCount = 2 }
  val doubleFadeSession = ControlSession(doubleFadeChannel, PRINCIPAL) { it() }
  try {
    doubleFadeChannel.requests.clear()
    check(doubleFadeSession.status()["leaseActive"] == false)
    check(doubleFadeChannel.requests.count { it.first == "GetControlStatus" } == 3) {
      "Idle readControlStatus should retry twice across brief RF fade and succeed on attempt 3"
    }
    doubleFadeSession.acquire()
    doubleFadeChannel.failReleaseCount = 2
    val released = doubleFadeSession.interrupt()
    check(released["leaseActive"] == false) { "ReleaseControl should retry twice across brief RF fade and confirm" }
    check(doubleFadeChannel.requests.count { it.first == "ReleaseControl" } == 3)
  } finally { doubleFadeSession.close() }

  // Regression: haltImmediately() + cancelRecovery() clears stopping and releases held lease so subsequent actions/acquire succeed.
  val cancelRecChannel = FakeChannel()
  val cancelRecSession = ControlSession(cancelRecChannel, PRINCIPAL) { it() }
  try {
    cancelRecSession.acquire()
    cancelRecSession.haltImmediately()
    cancelRecSession.cancelRecovery()
    check(cancelRecChannel.requests.any { it.first == "Cancel" }) { "cancelRecovery must send Cancel RPC" }
    check(cancelRecChannel.requests.any { it.first == "ReleaseControl" }) { "cancelRecovery must release held lease" }
    // Subsequent acquire and action MUST NOT reject with busy!
    cancelRecSession.acquire()
    cancelRecSession.interrupt()
    cancelRecSession.action("disable", null)
  } finally { cancelRecSession.close() }

  // Regression: concurrent 100ms recovery heartbeats must NEVER overwrite/hide a cancellable foreground Start RPC from haltImmediately().
  val recRaceChannel = FakeChannel().apply { delayRecoveryStart = true }
  val recRaceSession = ControlSession(recRaceChannel, PRINCIPAL) { it() }
  try {
    recRaceSession.setRecoveryHeartbeat(true)
    var startErr: Throwable? = null
    val startDone = CountDownLatch(1)
    val startThread = Thread {
      try { recRaceSession.recovery("start") } catch (t: Throwable) { startErr = t } finally { startDone.countDown() }
    }
    startThread.start()
    check(recRaceChannel.recoveryStartEntered.await(2, TimeUnit.SECONDS))
    // Wait long enough for at least 2 heartbeats to run and complete while Start is still in flight.
    Thread.sleep(260)
    check(recRaceChannel.recoveryHeartbeatCount >= 2) {
      "Expected recovery heartbeats while Start is waiting, got ${recRaceChannel.recoveryHeartbeatCount}"
    }
    recRaceSession.haltImmediately()
    check(recRaceChannel.recoveryStartCancelled.await(1, TimeUnit.SECONDS)) {
      "haltImmediately must cancel in-flight Start even after intervening Heartbeat completions"
    }
    check(startDone.await(1, TimeUnit.SECONDS))
    check((startErr as? ControlSession.Failure)?.code == "cancelled") {
      "Expected Start to abort with cancelled, got $startErr"
    }
    recRaceSession.setRecoveryHeartbeat(false)
    recRaceChannel.recoveryStartResume.countDown()
  } finally { recRaceSession.close() }

  // End-to-end BrainStem v1 RobotRecovery lifecycle: grounded auto-disable -> Enter(op_id) -> Heartbeat(token) -> Enable(token) -> Start(op_id, token) -> Standing -> Exit(token).
  val v1RecChannel = FakeChannel().apply { kind = 1; enabled = true }
  val v1RecSession = ControlSession(v1RecChannel, PRINCIPAL) { it() }
  try {
    val entered = v1RecSession.recovery("enter")
    check(entered["phase"] == "selected" && entered["sessionSelected"] == true) { "Enter must project Preparing -> selected: $entered" }
    check(!entered.containsKey("sessionToken") && !entered.containsKey("session_token")) { "sessionToken must stay native-only" }
    check(v1RecChannel.requests.any { it.first == "Disable" }) { "Enter on Grounded+enabled must safely disable motors on floor first" }
    val enterReq = v1RecChannel.requests.first { it.first == "Enter" }.second
    check(enterReq.isNotEmpty()) { "Enter must send non-empty operation_id payload" }

    v1RecSession.setRecoveryHeartbeat(true)
    Thread.sleep(130)
    val hbReq = v1RecChannel.requests.last { it.first == "Heartbeat" }.second
    check(hbReq.contentEquals(ControlWire.recoverySessionRequest("rec-fake-tok-99"))) {
      "Heartbeat must carry native recovery session_token"
    }

    val enabledRes = v1RecSession.recovery("enable")
    check(enabledRes["phase"] == "enabled" && enabledRes["sessionSelected"] == true) { "Enable must project Waiting -> enabled: $enabledRes" }
    val enableReq = v1RecChannel.requests.last { it.first == "Enable" }.second
    check(enableReq.contentEquals(ControlWire.recoverySessionRequest("rec-fake-tok-99"))) {
      "Enable must send recovery session_token"
    }

    val startedRes = v1RecSession.recovery("start")
    check(startedRes["phase"] == "getting-up" && startedRes["sessionSelected"] == true) { "Start must project Accepted+Recovering -> getting-up: $startedRes" }
    val startReq = v1RecChannel.requests.last { it.first == "Start" }.second
    check(startReq.isNotEmpty() && String(startReq).contains("rec-fake-tok-99")) {
      "Start must send operation_id and session_token"
    }

    v1RecChannel.recoveryPhase = 9 // Standing
    val standingRes = v1RecSession.recovery("status")
    check(standingRes["phase"] == "stable-stand" && standingRes["stableStand"] == true && standingRes["locomotionAvailable"] == true) {
      "Standing phase=9 must project stable-stand: $standingRes"
    }

    val exitedRes = v1RecSession.recovery("exit")
    check(exitedRes["phase"] == "absent" && exitedRes["sessionSelected"] == false) { "Exit must return absent: $exitedRes" }
    val exitReq = v1RecChannel.requests.last { it.first == "Exit" }.second
    check(exitReq.contentEquals(ControlWire.recoverySessionRequest("rec-fake-tok-99"))) {
      "Exit must send recovery session_token"
    }

    // Cancel during active recovery disables motors, transitions to Failed, and auto-Exits cleanly once disabled.
    v1RecChannel.kind = 1
    v1RecChannel.enabled = false
    v1RecSession.recovery("enter")
    v1RecSession.recovery("enable")
    v1RecSession.recovery("start")
    val cancelledRes = v1RecSession.cancelRecovery()
    check(cancelledRes["phase"] == "absent" && cancelledRes["sessionSelected"] == false) {
      "cancelRecovery on confirmed-disabled Failed session must auto-Exit to absent: $cancelledRes"
    }
    check(v1RecChannel.requests.last().first == "Exit") { "cancelRecovery must follow up with Exit when Failed & disabled" }
  } finally { v1RecSession.close() }

  // Regression R6-P0-03 & R7-P2-01 & R7-P0-05 (Native):
  // 1) After attempt #1 emergencyStop() fails ReleaseControl + Damp (leaving stopUnconfirmed=true and token=""),
  //    attempt #2 emergencyStop() on the SAME native session recovers via GetControlStatus -> Damp -> GetControlStatus -> verified damping!
  val retryStopChannel = FakeChannel().apply { kind = 3; enabled = true }
  val retryStopSession = ControlSession(retryStopChannel, PRINCIPAL) { it() }
  try {
    retryStopSession.acquire()
    retryStopChannel.failWalk = true
    retryStopChannel.failRelease = true
    retryStopChannel.failStatusCount = 10
    expectFailure("stop_unconfirmed") { retryStopSession.emergencyStop() }
    // Network recovers on attempt #2: robot is still walking under external/uncertain control -> Damp confirms damping!
    retryStopChannel.failWalk = false
    retryStopChannel.failRelease = false
    retryStopChannel.failStatusCount = 0
    retryStopChannel.kind = 3
    retryStopChannel.enabled = true
    retryStopChannel.owner = 0
    retryStopChannel.lease = false
    retryStopChannel.requests.clear()
    val recoveredStop = retryStopSession.emergencyStop()
    check(retryStopChannel.requests.map { it.first } == listOf("GetControlStatus", "Damp", "GetControlStatus")) {
      "R7-P2-01 native retry must execute exact GetControlStatus -> Damp -> GetControlStatus sequence: ${retryStopChannel.requests.map { it.first }}"
    }
    @Suppress("UNCHECKED_CAST") val stopSt = recoveredStop["status"] as Map<String, Any>
    check(stopSt["fsmKind"] == "damping") {
      "R7-P2-01 native retry after stopUnconfirmed must confirm physical damping via Damp+readback: $recoveredStop"
    }
  } finally { retryStopSession.close() }

    // 2) Held local lease where ReleaseControl preserves owner=yunzhuo & fsmKind=walking MUST NOT confirm stop;
    //    emergencyStop() must call Damp (which unconditionally preempts YunZhuo) and confirm damping!
    val yzAfterLeaseChannel = FakeChannel().apply { kind = 3; enabled = true; preserveOwnerOnRelease = true }
    val yzAfterLeaseSession = ControlSession(yzAfterLeaseChannel, PRINCIPAL) { it() }
    try {
      yzAfterLeaseSession.acquire()
      // Simulate YunZhuo taking over while local lease release executes (ReleaseControl preserves owner=2, kind=3, enabled=true)
      yzAfterLeaseChannel.owner = 2
      yzAfterLeaseChannel.kind = 3
      yzAfterLeaseChannel.enabled = true
      yzAfterLeaseChannel.requests.clear()
      val stopRes = yzAfterLeaseSession.emergencyStop()
      check(yzAfterLeaseChannel.requests.map { it.first } == listOf("WalkChecked", "ReleaseControl", "GetControlStatus", "Damp", "GetControlStatus")) {
        "P0-01 native yunzhuo takeover must execute WalkChecked -> ReleaseControl -> GetControlStatus -> Damp -> GetControlStatus: ${yzAfterLeaseChannel.requests.map { it.first }}"
      }
      @Suppress("UNCHECKED_CAST") val st = stopRes["status"] as Map<String, Any>
      check(st["fsmKind"] == "damping" && st["owner"] == "none") {
        "P0-01 native Damp must confirm damping & owner=none: $stopRes"
      }
    } finally { yzAfterLeaseSession.close() }

    // 3) Regression R7-P0-05 (Native): contradictory { owner=yunzhuo, fsmKind=walking } after Damp
    //    must NEVER confirm emergencyStop and must throw stop_unconfirmed!
    val contradictoryChannel = FakeChannel().apply { kind = 3; enabled = true; owner = 2; lease = false; disableKeepsWalking = true; dampKeepsWalking = true }
    val contradictorySession = ControlSession(contradictoryChannel, PRINCIPAL) { it() }
    try {
      contradictoryChannel.requests.clear()
      expectFailure("stop_unconfirmed") { contradictorySession.emergencyStop() }
      check(contradictoryChannel.requests.map { it.first } == listOf("GetControlStatus", "Damp", "GetControlStatus")) {
        "R7-P0-05 contradictory walking+yunzhuo must attempt Damp + readback and reject: ${contradictoryChannel.requests.map { it.first }}"
      }
    } finally { contradictorySession.close() }

  // 4) Regression R8-P0-04 (Native): cross-mode setSpeedLimit("normal", 0.7) from "high" while holding own lease
  //    MUST execute WalkChecked -> ReleaseControl BEFORE SetSpeedMode!
  val crossModeChannel = FakeChannel().apply { kind = 3; enabled = true }
  val crossModeSession = ControlSession(crossModeChannel, PRINCIPAL) { it() }
  try {
    crossModeSession.setSpeedLimit("high", null)
    crossModeSession.acquire()
    crossModeChannel.requests.clear()
    val res = crossModeSession.setSpeedLimit("normal", 0.7)
    val methods = crossModeChannel.requests.map { it.first }
    val releaseIdx = methods.indexOf("ReleaseControl")
    val speedIdx = methods.indexOf("SetSpeedMode")
    check(releaseIdx >= 0 && speedIdx > releaseIdx && methods.contains("WalkChecked")) {
      "R8-P0-04 native cross-mode setSpeedLimit(normal, 0.7) from high must zero & release lease BEFORE SetSpeedMode: $methods"
    }
    check(res["leaseActive"] == false) { "R8-P0-04 cross-mode setSpeedLimit must leave leaseActive=false: $res" }
  } finally { crossModeSession.close() }

  // 5) Regression R8-P2-03 (Native): delayRelease=true + preserveOwnerOnRelease=true + YunZhuo takeover
  //    MUST preserve owner=2 (not hardcode owner=0) and escalate emergencyStop to Disable!
  val delayPreserveChannel = FakeChannel().apply {
    kind = 3
    enabled = true
    delayRelease = true
    preserveOwnerOnRelease = true
  }
  val delayPreserveSession = ControlSession(delayPreserveChannel, PRINCIPAL) { it() }
  try {
    delayPreserveSession.acquire()
    delayPreserveChannel.owner = 2
    delayPreserveChannel.kind = 3
    delayPreserveChannel.enabled = true
    delayPreserveChannel.requests.clear()
    var stopOut: Map<String, Any>? = null
    var stopErr: Throwable? = null
    val stopDone = CountDownLatch(1)
    Thread {
      try { stopOut = delayPreserveSession.emergencyStop() } catch (t: Throwable) { stopErr = t } finally { stopDone.countDown() }
    }.start()
    check(delayPreserveChannel.releaseEntered.await(2, TimeUnit.SECONDS))
    delayPreserveChannel.releaseResume.countDown()
    check(stopDone.await(3, TimeUnit.SECONDS))
    check(stopErr == null && stopOut != null) { "R8-P2-03 delayed preserveOwnerOnRelease stop failed: $stopErr" }
    check(delayPreserveChannel.requests.map { it.first } == listOf("WalkChecked", "ReleaseControl", "GetControlStatus", "Damp", "GetControlStatus")) {
      "R8-P2-03 delayed preserveOwnerOnRelease must preserve YunZhuo owner and invoke Damp: ${delayPreserveChannel.requests.map { it.first }}"
    }
  } finally { delayPreserveSession.close() }

  // 6) Regression R14-P1-05 & R15-P2-01 (Native):
  //    (a) status(refreshProfile = true) forces GetProfile even within the 2000ms cache window.
  //    (b) cancelled GetProfile does NOT stamp profileReadAt, so the very next status() retries GetProfile immediately.
  val profileRefreshChannel = FakeChannel()
  val profileRefreshSession = ControlSession(profileRefreshChannel, PRINCIPAL) { it() }
  try {
    SystemClock.setTestElapsedRealtime(10_000L)
    val initial = profileRefreshSession.status(refreshProfile = false)
    check(initial["profile"] is Map<*, *>) { "First status() must fetch profile" }
    profileRefreshChannel.requests.clear()
    SystemClock.setTestElapsedRealtime(10_500L)
    val cached = profileRefreshSession.status(refreshProfile = false)
    check(cached["profile"] == null && profileRefreshChannel.requests.none { it.first == "GetProfile" }) {
      "Regular status() within 2000ms should skip GetProfile"
    }
    val forced = profileRefreshSession.status(refreshProfile = true)
    check(forced["profile"] is Map<*, *> && profileRefreshChannel.requests.count { it.first == "GetProfile" } == 1) {
      "R14-P1-05: status(refreshProfile = true) must force GetProfile within 2000ms window"
    }
    // Advance past 2000ms so next status() starts GetProfile, then cancel it via haltImmediately().
    SystemClock.setTestElapsedRealtime(13_000L)
    profileRefreshChannel.delayProfile = true
    profileRefreshChannel.requests.clear()
    var cancelErr: Throwable? = null
    val cancelThread = Thread {
      try { profileRefreshSession.status(refreshProfile = false) } catch (t: Throwable) { cancelErr = t }
    }
    cancelThread.start()
    check(profileRefreshChannel.profileEntered.await(2, TimeUnit.SECONDS))
    profileRefreshSession.haltImmediately()
    profileRefreshChannel.releaseProfile.countDown()
    cancelThread.join(2000)
    check(cancelErr is ControlSession.Failure && (cancelErr as ControlSession.Failure).code == "cancelled") {
      "Cancelled GetProfile must throw cancelled, got $cancelErr"
    }
    // 100ms later, status(refreshProfile = false) MUST immediately retry GetProfile (not locked out for 2000ms)!
    profileRefreshChannel.delayProfile = false
    profileRefreshChannel.requests.clear()
    SystemClock.setTestElapsedRealtime(13_100L)
    val retried = profileRefreshSession.status(refreshProfile = false)
    check(retried["profile"] is Map<*, *> && profileRefreshChannel.requests.count { it.first == "GetProfile" } == 1) {
      "R15-P2-01: cancelled GetProfile must not stamp profileReadAt or cause a 2s profile-sync lockout"
    }
  } finally {
    SystemClock.setTestElapsedRealtime(-1L)
    profileRefreshSession.close()
  }

  println("PASS: native lease/ACK/cancellation/stop and grounded disabled profile gate")
}
