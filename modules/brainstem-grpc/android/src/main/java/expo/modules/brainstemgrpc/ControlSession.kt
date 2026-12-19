package expo.modules.brainstemgrpc

import android.os.SystemClock
import io.grpc.CallOptions
import io.grpc.ClientCall
import io.grpc.ManagedChannel
import io.grpc.Metadata
import io.grpc.MethodDescriptor
import io.grpc.Status
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/** One endpoint, one authenticated channel, one in-memory lease. No reconnect or replay. */
internal class ControlSession(
  val channel: ManagedChannel,
  private val principal: String,
  private val lanDev: Boolean = false,
  private val queueCleanup: (() -> Unit) -> Unit
) {
  val id: String = UUID.randomUUID().toString()
  private val closed = AtomicBoolean(false)
  private val armed = AtomicBoolean(false)
  private val stopping = AtomicBoolean(false)
  private val releasing = AtomicBoolean(false)
  private val emergencyStopping = AtomicBoolean(false)
  private val motionIntent = AtomicBoolean(false)
  private val cancellationEpoch = AtomicLong(0)
  private val recoveryCancellationEpoch = AtomicLong(0)
  private val dispatchLock = Any()
  private val watchdog = Executors.newSingleThreadScheduledExecutor()
  // Keep blocking recovery heartbeats & stream retries off the 25ms deadman safety watchdog thread.
  private val backgroundScheduler = Executors.newSingleThreadScheduledExecutor()
  @Volatile private var call: ClientCall<ByteArray, ByteArray>? = null
  // Track all in-flight recovery calls (foreground commands + background 100ms heartbeats)
  // under dispatchLock so a heartbeat never overwrites/hides a cancellable foreground Start call.
  private val recoveryCalls = LinkedHashSet<ClientCall<ByteArray, ByteArray>>()
  @Volatile private var imuCall: ClientCall<ByteArray, ByteArray>? = null
  @Volatile private var imuGeneration = 0L
  @Volatile private var historyCall: ClientCall<ByteArray, ByteArray>? = null
  @Volatile private var historyGeneration = 0L
  private var recoveryHeartbeat: ScheduledFuture<*>? = null
  private val recoveryHeartbeatBusy = AtomicBoolean(false)
  @Volatile private var lastRecoveryHeartbeatAt = 0L
  @Volatile private var recoveryHeartbeatError: String? = null
  @Volatile private var recoverySessionToken = ""
  @Volatile private var recoveryOperationId = ""
  private val recoveryOpCounter = AtomicLong(0)
  @Volatile private var lastInputAt = 0L
  private var lastWireAt = 0L
  private var lastWalkAckAt = 0L
  @Volatile private var token = ""
  private var sequence = 0L
  private var sequenceCertain = true
  private var principalVerified = false
  private var leaseOwnerMatched = false
  private var stopUnconfirmed = false
  private var profileReadAt: Long? = null

  init {
    watchdog.scheduleAtFixedRate({
      if (armed.get() && motionIntent.get() && !inputFresh(lastInputAt)) {
        haltImmediately()
        queueCleanup { runCatching { interrupt() } }
      }
    }, 25, 25, TimeUnit.MILLISECONDS)
  }

  fun initialStatus(): Map<String, Any> {
    return status(refreshProfile = true)
  }

  fun status(refreshProfile: Boolean = false, epoch: Long = captureEpoch()): Map<String, Any> {
    checkOpen()
    requireEpoch(epoch)
    val bytes = readControlStatus(allowTransientRetry = !armed.get(), epoch = epoch)
    val value = ControlStatusParser.parse(bytes)
    if (armed.get() && (!value.boolean("grpcLeaseActive") || value["owner"] != "grpc"
        || value.boolean("criticalMotorFault") || !value.boolean("motorOutputEnabled")
        || runCatching { ControlWire.requireLeaseOwner(bytes, principal, sequence) }.isFailure)) {
      // Server revoked lease or another controller (e.g. YunZhuo) took over.
      // Disarm local lease state without bumping cancellationEpoch so this status() read succeeds
      // cleanly instead of rejecting with "cancelled" and tearing down the entire gRPC session.
      armed.set(false)
      token = ""
      sequence = 0
      sequenceCertain = true
      leaseOwnerMatched = false
      motionIntent.set(false)
      stopping.set(false)
    }
    val result = envelope(value)
    val now = SystemClock.elapsedRealtime()
    // Profile reads never block the motion RPC queue while a lease is held,
    // and carry the captured cancellation epoch so an intervening haltImmediately() aborts immediately.
    if (!armed.get() && (refreshProfile || profileReadAt == null || now - profileReadAt!! >= 2000L)) {
      requireEpoch(epoch)
      return try {
        val parsedProfile = ProfileInfoParser.parse(rpc("GetProfile", EMPTY, 750, epoch = epoch))
        profileReadAt = now
        result + mapOf("profile" to parsedProfile)
      } catch (error: Failure) {
        if (error.code in listOf("unimplemented", "unavailable", "timeout", "busy")) {
          profileReadAt = now
          result + mapOf("profileUnavailable" to true)
        } else throw error
      } catch (_: java.io.IOException) {
        profileReadAt = now
        result + mapOf("profileUnavailable" to true)
      }
    }
    return result
  }

  fun captureEpoch(): Long = cancellationEpoch.get()
  fun captureRecoveryEpoch(): Long = recoveryCancellationEpoch.get()

  fun requireEpoch(expected: Long) {
    synchronized(dispatchLock) {
      checkOpen()
      if (expected != cancellationEpoch.get()) throw Failure("cancelled")
    }
  }

  fun action(action: String, profileName: String?, epoch: Long = captureEpoch()): Map<String, Any> {
    checkOpen()
    requireEpoch(epoch)
    if (stopping.get()) throw Failure("busy")
    interrupt()
    val before = ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, epoch = epoch))
    val method = when (action) {
      "enable" -> "Enable"
      "disable" -> "Disable"
      "stand-up" -> "StandUp"
      "sit-down" -> "SitDown"
      "switch-profile" -> "SwitchProfile"
      "set-zero" -> "SetZero"
      "clear-motor-fault" -> "ClearMotorFault"
      "play-gesture" -> "PlayGesture"
      else -> throw Failure("config")
    }
    if (action == "clear-motor-fault") {
      if (before["owner"] == "yunzhuo") throw Failure("precondition")
    } else if (action != "disable") {
      val isGesture = before["fsmKind"] == "transitioning" && before["transition"] == "gesture"
      val allowDuringGesture = isGesture && (action == "stand-up" || action == "sit-down")
      if (before["owner"] == "yunzhuo" || before.boolean("criticalMotorFault")
          || before["fsmKind"] == "damping"
          || (before["fsmKind"] == "transitioning" && !allowDuringGesture)) throw Failure("precondition")
      if (action == "stand-up" || action == "sit-down") {
        if (!before.boolean("motorOutputEnabled")) throw Failure("precondition")
      }
      if (action == "stand-up" && before["fsmKind"] == "walking"
          && before.boolean("grpcLeaseActive")) throw Failure("precondition")
      if (action == "sit-down" && before.boolean("grpcLeaseActive")) throw Failure("precondition")
      if (action == "set-zero" && (before["fsmKind"] != "grounded"
          || before.boolean("motorOutputEnabled")
          || before.boolean("grpcLeaseActive"))) throw Failure("precondition")
      if (action == "play-gesture" && (!before.boolean("motorOutputEnabled")
          || before["fsmKind"] != "standing" || before.boolean("grpcLeaseActive"))) throw Failure("precondition")
    }
    var motionSlotRequest = false
    val request = when (action) {
      "switch-profile" -> {
        if (before["fsmKind"] !in listOf("grounded", "standing", "walking")
            || before.boolean("grpcLeaseActive")) throw Failure("precondition")
        if (profileName.isNullOrBlank() || profileName.length > 256) throw Failure("config")
        val profile = ProfileInfoParser.parse(rpc("GetProfile", EMPTY, epoch = epoch))
        val capabilities = (profile["modeCapabilities"] as? List<*>)?.filterIsInstance<Map<*, *>>() ?: emptyList()
        motionSlotRequest = capabilities.any { it["kind"] == "locomotion" || it["kind"] == "body-height" }
        if (motionSlotRequest) {
          val capability = capabilities.filter { it["id"] == profileName }.singleOrNull()
          if (capability == null || (capability["kind"] != "locomotion" && capability["kind"] != "body-height")
              || capability["available"] != true || capability["availability"] != "available") throw Failure("precondition")
        } else {
          val available = profile["available"] as? List<*> ?: throw Failure("invalid_response")
          if (!available.contains(profileName)) throw Failure("precondition")
        }
        ControlWire.stringRequest(profileName)
      }
      "play-gesture" -> {
        val gestureName = profileName?.trim().orEmpty()
        if (gestureName.isEmpty() || gestureName.length > GestureListParser.MAX_NAME_CHARS || gestureName.contains('\u0000')) {
          throw Failure("config")
        }
        try { ControlWire.stringRequest(gestureName) } catch (_: IllegalArgumentException) { throw Failure("config") }
      }
      "clear-motor-fault" -> {
        if (profileName.isNullOrBlank()) EMPTY
        else {
          val ids = try {
            profileName.split(',').map { it.trim().toInt() }.toIntArray()
          } catch (_: NumberFormatException) {
            throw Failure("config")
          }
          try { ControlWire.clearFaultRequest(ids) } catch (_: IllegalArgumentException) { throw Failure("config") }
        }
      }
      else -> EMPTY
    }
    val response = try {
      rpc(method, request, epoch = epoch)
    } catch (error: Failure) {
      if (action == "switch-profile" && error.code == "precondition"
          && before["fsmKind"] == "walking" && before.boolean("motorOutputEnabled")) {
        recoverStandingForProfileSwitch(epoch)
        rpc(method, request, epoch = epoch)
      } else {
        throw error
      }
    }
    principalVerified = !lanDev
    val result = status(epoch = epoch).toMutableMap()
    if (action == "switch-profile") {
      val profile = ProfileInfoParser.parse(response)
      @Suppress("UNCHECKED_CAST")
      val afterStatus = result["status"] as? Map<String, Any>
      // Modern brainstem accepts online profile switch from low body-height or stationary walking by entering
      // Transitioning (smoothly rising to standing height & blending) before activeModeId flips.
      val switchingInProgress = afterStatus?.get("fsmKind") == "transitioning"
      if (motionSlotRequest) {
        if (profile["activeModeId"] != profileName && !switchingInProgress) throw Failure("action_failed")
      } else if (profile["current"] != profileName && !switchingInProgress) {
        throw Failure("invalid_response")
      }
      result["profile"] = profile
    }
    return result
  }

  private fun recoverStandingForProfileSwitch(epoch: Long) {
    requireEpoch(epoch)
    rpc("StandUp", EMPTY, epoch = epoch)
    val deadline = SystemClock.elapsedRealtime() + STAND_RECOVERY_TIMEOUT_MS
    while (true) {
      requireEpoch(epoch)
      val current = ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, epoch = epoch))
      if (current["owner"] == "yunzhuo" || current.boolean("criticalMotorFault") || current.boolean("grpcLeaseActive")) {
        throw Failure("precondition")
      }
      val fsm = current["fsmKind"]
      if (fsm == "standing") return
      if (fsm != "transitioning" && fsm != "walking") throw Failure("precondition")
      if (SystemClock.elapsedRealtime() >= deadline) throw Failure("precondition")
      try {
        Thread.sleep(STAND_RECOVERY_POLL_MS)
      } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
        throw Failure("cancelled")
      }
    }
  }

  fun acquire(epoch: Long = captureEpoch()): Map<String, Any> {
    checkOpen()
    requireEpoch(epoch)
    if (armed.get() || token.isNotEmpty() || stopping.get()) throw Failure("busy")
    val before = ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, epoch = epoch))
    val isGesture = before["fsmKind"] == "transitioning" && before["transition"] == "gesture"
    if (before["owner"] == "yunzhuo") throw Failure("preempted")
    if (!before.boolean("motorOutputEnabled") || before.boolean("criticalMotorFault")
        || (before["fsmKind"] !in listOf("standing", "walking") && !isGesture)
        || before.boolean("grpcLeaseActive")) throw Failure("precondition")
    val leaseBytes = rpc("AcquireControl", ControlWire.stringRequest(principal), epoch = epoch)
    val lease = ControlWire.lease(leaseBytes)
    if (!lease.accepted) {
      if (lease.status["owner"] == "yunzhuo") throw Failure("preempted")
      throw Failure("precondition")
    }
    token = lease.token
    try {
      synchronized(dispatchLock) {
        requireEpoch(epoch)
        ControlWire.requireLeaseOwner(ControlWire.nestedStatus(leaseBytes, 5), principal, 0)
        if (lease.status["owner"] != "grpc" || !lease.status.boolean("grpcLeaseActive")) throw Failure("invalid_response")
        sequence = 0
        sequenceCertain = true
        lastWireAt = 0
        lastWalkAckAt = 0
        lastInputAt = SystemClock.elapsedRealtime()
        stopping.set(false)
        motionIntent.set(false)
        armed.set(true)
      }
      val zero = walk(0.0, 0.0, 0.0, lastInputAt, epoch)
      principalVerified = !lanDev
      return zero + mapOf("principalVerified" to principalVerified)
    } catch (error: Exception) {
      if (error is Failure && error.code == "preempted") {
        retirePreemptedLease()
        throw error
      }
      haltImmediately()
      runCatching { interrupt() }
      throw error
    }
  }

  private fun inputFresh(sampledAt: Long): Boolean {
    val current = SystemClock.elapsedRealtime()
    return sampledAt >= 0L && sampledAt <= current && current - sampledAt <= INPUT_MAX_AGE_MS
  }

  /** Physical input retains its original SDK request time; touch retains bridge ingress time. */
  fun input(x: Double, y: Double, yaw: Double, receivedAt: Long, epoch: Long = captureEpoch()): Map<String, Any> {
    checkOpen()
    requireEpoch(epoch)
    if (!armed.get() || stopping.get() || token.isEmpty()) throw Failure("not_armed")
    if (!inputFresh(receivedAt)) {
      haltImmediately(); runCatching { interrupt() }; throw Failure("stale_input")
    }
    return try { walk(x, y, yaw, receivedAt, epoch) } catch (error: Exception) {
      if (error is Failure && error.code == "preempted") {
        retirePreemptedLease()
        throw error
      }
      haltImmediately(); runCatching { interrupt() }; throw error
    }
  }

  private fun walk(x: Double, y: Double, yaw: Double, receivedAt: Long, epoch: Long): Map<String, Any> {
    if (!armed.get() || stopping.get()) throw Failure("not_armed")
    // Direct velocity RPC uses the deployed Brainstem protocol bounds, not a second low-speed cap.
    if (!x.isFinite() || !y.isFinite() || !yaw.isFinite() || kotlin.math.abs(x) > ControlWire.MAX_LINEAR_MPS
        || kotlin.math.abs(y) > ControlWire.MAX_LINEAR_MPS || kotlin.math.abs(yaw) > ControlWire.MAX_YAW_RPS) throw Failure("config")
    waitWireInterval()
    if (!armed.get() || stopping.get() || !inputFresh(receivedAt)) throw Failure("stale_input")
    val next = sequence + 1
    if (next <= 0 || next > 9_007_199_254_740_991L) throw Failure("invalid_response")
    // Zero after movement remains guarded until its ACK; an initial zero needs no input heartbeat.
    if (x != 0.0 || y != 0.0 || yaw != 0.0) motionIntent.set(true)
    lastInputAt = receivedAt
    sequenceCertain = false
    val response = rpc("WalkChecked", ControlWire.walk(token, next, x, y, yaw), MOTION_DEADLINE_MS, epoch, receivedAt)
    val ack = ControlWire.ack(response)
    if (ack.status["owner"] == "yunzhuo" && !ack.status.boolean("grpcLeaseActive")
        && !ack.status.boolean("criticalMotorFault")) {
      throw Failure("preempted")
    }
    if (!ack.accepted || ack.sequence != next || ack.reason != 0) throw Failure("command_rejected")
    ControlWire.requireLeaseOwner(ControlWire.nestedStatus(response, 4), principal, next)
    if (!ack.status.boolean("grpcLeaseActive") || ack.status["owner"] != "grpc"
        || ack.status.boolean("criticalMotorFault") || !ack.status.boolean("motorOutputEnabled")) throw Failure("command_rejected")
    lastWalkAckAt = SystemClock.elapsedRealtime()
    sequence = next
    leaseOwnerMatched = true
    sequenceCertain = true
    lastInputAt = receivedAt
    if (x == 0.0 && y == 0.0 && yaw == 0.0) motionIntent.set(false)
    if (!armed.get() || stopping.get()) throw Failure("stale_input")
    return envelope(ack.status) + mapOf("sequence" to sequence)
  }

  /** Hardware remote already revoked our gRPC lease on the robot; retire local lease cleanly while keeping channel open. */
  private fun retirePreemptedLease() {
    synchronized(dispatchLock) {
      cancellationEpoch.incrementAndGet()
      armed.set(false)
      token = ""
      leaseOwnerMatched = false
      sequence = 0
      sequenceCertain = true
      motionIntent.set(false)
      stopUnconfirmed = false
      stopping.set(false)
    }
  }

  /** Cancels in-flight control immediately before queued cleanup; future input cannot resurrect it. */
  fun haltImmediately() {
    synchronized(dispatchLock) {
      cancellationEpoch.incrementAndGet()
      recoveryCancellationEpoch.incrementAndGet()
      armed.set(false)
      leaseOwnerMatched = false
      stopping.set(true)
      // Never sabotage an already in-flight ReleaseControl or EmergencyStop safety RPC with Status.CANCELLED.
      if (!releasing.get() && !emergencyStopping.get()) {
        call?.cancel("Control interrupted", null)
      }
      for (activeRecovery in recoveryCalls.toList()) {
        activeRecovery.cancel("Control interrupted", null)
      }
    }
  }

  /** Preempts in-flight recovery RPCs without cancelling an active emergency stop or non-recovery control RPC. */
  fun haltRecoveryOnly() {
    synchronized(dispatchLock) {
      recoveryCancellationEpoch.incrementAndGet()
      for (activeRecovery in recoveryCalls.toList()) {
        activeRecovery.cancel("Recovery cancelled", null)
      }
    }
  }

  fun interrupt(): Map<String, Any> {
    armed.set(false)
    stopping.set(true)
    var projected: Map<String, Any>? = null
    val held = token
    var releaseConfirmed = held.isEmpty() && !stopUnconfirmed
    try {
      if (held.isNotEmpty() && !channel.isShutdown) {
        // A rejected/uncertain ACK is never retried with a guessed sequence. Release alone is safe.
        if (sequenceCertain) runCatching {
          waitWireInterval(afterAck = false)
          val ack = ControlWire.ack(rpc("WalkChecked", ControlWire.walk(held, sequence + 1, 0.0, 0.0, 0.0), MOTION_DEADLINE_MS))
          if (ack.accepted && ack.reason == 0 && ack.sequence == sequence + 1) projected = ack.status
        }
        releasing.set(true)
        try {
          for (attempt in 0..2) {
            var serverReplied = false
            runCatching {
              val released = ControlStatusParser.parse(rpc("ReleaseControl", ControlWire.stringRequest(held), RELEASE_DEADLINE_MS))
              serverReplied = true
              if (!released.boolean("grpcLeaseActive") && released["owner"] != "grpc") {
                projected = released
                releaseConfirmed = true
              }
            }
            if (releaseConfirmed || serverReplied || channel.isShutdown || closed.get()) break
            if (attempt < 2) {
              try {
                Thread.sleep(RELEASE_RETRY_BACKOFF_MS)
              } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
                break
              }
            }
          }
        } finally {
          releasing.set(false)
        }
      }
    } finally {
      // Retire local authority even when the network cannot confirm remote revocation.
      token = ""
      leaseOwnerMatched = false
      sequence = 0
      sequenceCertain = true
      motionIntent.set(false)
      stopUnconfirmed = !releaseConfirmed
      stopping.set(!releaseConfirmed)
    }
    if (!releaseConfirmed) throw Failure("stop_unconfirmed")
    return mapOf("sessionId" to id, "leaseActive" to false, "principalVerified" to principalVerified, "leaseOwnerMatched" to false) +
      (projected?.let { mapOf("status" to it) } ?: emptyMap())
  }

  private fun isStopConfirmedStatus(status: Map<String, Any>): Boolean {
    val fsm = status["fsmKind"] as? String
    if (fsm == "walking" || fsm == "transitioning") return false
    return !status.boolean("motorOutputEnabled") || fsm == "damping" || fsm == "grounded"
  }

  private fun awaitDampStopConfirmation(): Map<String, Any>? {
    val deadline = SystemClock.elapsedRealtime() + DAMP_CONFIRM_TIMEOUT_MS
    while (true) {
      if (channel.isShutdown || closed.get()) return null
      val polled = runCatching {
        ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, RELEASE_DEADLINE_MS))
      }.getOrNull() ?: return null
      if (isStopConfirmedStatus(polled) && polled["owner"] == "none") return polled
      val fsm = polled["fsmKind"] as? String
      val smoothStopping = fsm == "transitioning" && polled["owner"] == "none"
      if (!smoothStopping || SystemClock.elapsedRealtime() >= deadline) return polled
      try {
        Thread.sleep(DAMP_CONFIRM_POLL_MS)
      } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
        return null
      }
    }
  }

  /**
   * Explicit user E-Stop: stops App's own lease cleanly via WalkChecked(0)+ReleaseControl,
   * or halts external motion/motors (LingTu, AskMe, YunZhuo) on Brainstem when App holds no lease.
   * Never reports confirmed stop without observed post-stop confirmation from the robot.
   */
  fun emergencyStop(): Map<String, Any> {
    emergencyStopping.set(true)
    try {
      val hadLocalToken = token.isNotEmpty()
      var interruptFailure: Failure? = null
      var result = if (hadLocalToken) {
        try {
          interrupt()
        } catch (error: Failure) {
          interruptFailure = error
          null
        }
      } else {
        null
      }
      if (channel.isShutdown || closed.get()) {
        stopUnconfirmed = true
        stopping.set(true)
        throw interruptFailure ?: Failure("stop_unconfirmed")
      }
      if (interruptFailure != null) {
        // Attempt damped soft stop AND require live GetControlStatus readback (waiting for smooth
        // sit-down transitions to settle) before clearing stopUnconfirmed; otherwise fail closed.
        val damped = runCatching { rpc("Damp", EMPTY, MOTION_DEADLINE_MS); true }.getOrDefault(false)
        val verified = if (damped) awaitDampStopConfirmation() else null
        if (verified != null && isStopConfirmedStatus(verified) && verified["owner"] == "none") {
          stopUnconfirmed = false
          stopping.set(false)
          return mapOf(
            "sessionId" to id, "leaseActive" to false, "principalVerified" to principalVerified,
            "leaseOwnerMatched" to false, "status" to verified
          )
        }
        stopUnconfirmed = true
        stopping.set(true)
        throw interruptFailure
      }
      @Suppress("UNCHECKED_CAST")
      val releasedStatus = result?.get("status") as? Map<String, Any>
      val localReleaseConfirmedStop = hadLocalToken && releasedStatus != null && (
        isStopConfirmedStatus(releasedStatus)
        || (
          !releasedStatus.boolean("grpcLeaseActive")
          && releasedStatus["owner"] == "none"
          && (releasedStatus["fsmKind"] as? String) == "standing"
        )
      )
      if (!localReleaseConfirmedStop) {
        val current = runCatching {
          ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, RELEASE_DEADLINE_MS))
        }.getOrNull()
        if (current == null) {
          // Pre-stop status could not be read: issue safe soft-stop (Damp, never blind Disable)
          // and require live post-stop readback (waiting for smooth sit-down) before confirming.
          val damped = runCatching { rpc("Damp", EMPTY, MOTION_DEADLINE_MS); true }.getOrDefault(false)
          val verified = if (damped) awaitDampStopConfirmation() else null
          if (verified == null || !isStopConfirmedStatus(verified) || verified["owner"] != "none") {
            stopUnconfirmed = true
            stopping.set(true)
            throw Failure("stop_unconfirmed")
          }
          stopUnconfirmed = false
          stopping.set(false)
          result = mapOf(
            "sessionId" to id, "leaseActive" to false, "principalVerified" to principalVerified,
            "leaseOwnerMatched" to false, "status" to verified
          )
        } else {
          val fsm = current["fsmKind"] as? String
          val active = current.boolean("motorOutputEnabled") || current["owner"] != "none"
            || fsm == "standing" || fsm == "walking" || fsm == "transitioning" || fsm == "damping"
          if (active) {
            // Brainstem Damp unconditionally preempts all control owners (including YunZhuo),
            // whereas Disable is rejected by ControlArbiter when YunZhuo holds control.
            var halted = runCatching { rpc("Damp", EMPTY, MOTION_DEADLINE_MS); true }.getOrDefault(false)
            if (!halted) {
              halted = runCatching { rpc("Disable", EMPTY, MOTION_DEADLINE_MS); true }.getOrDefault(false)
            }
            if (!halted) {
              stopUnconfirmed = true
              stopping.set(true)
              throw Failure("stop_unconfirmed")
            }
            val refreshed = awaitDampStopConfirmation()
            if (refreshed == null || !isStopConfirmedStatus(refreshed) || refreshed["owner"] != "none") {
              stopUnconfirmed = true
              stopping.set(true)
              throw Failure("stop_unconfirmed")
            }
            stopUnconfirmed = false
            stopping.set(false)
            result = mapOf(
              "sessionId" to id, "leaseActive" to false, "principalVerified" to principalVerified,
              "leaseOwnerMatched" to false, "status" to refreshed
            )
          } else {
            stopUnconfirmed = false
            stopping.set(false)
            result = mapOf(
              "sessionId" to id, "leaseActive" to false, "principalVerified" to principalVerified,
              "leaseOwnerMatched" to false, "status" to current
            )
          }
        }
      }
      return result ?: run {
        stopUnconfirmed = true
        stopping.set(true)
        throw Failure("stop_unconfirmed")
      }
    } finally {
      emergencyStopping.set(false)
    }
  }

  fun startImu(onSample: (Map<String, Any>) -> Unit) {
    val generation = synchronized(dispatchLock) {
      checkOpen()
      imuCall?.cancel("replaced", null)
      imuCall = null
      ++imuGeneration
    }
    openImuStream(generation, onSample)
  }

  private fun openImuStream(generation: Long, onSample: (Map<String, Any>) -> Unit) {
    synchronized(dispatchLock) {
      if (closed.get() || channel.isShutdown || generation != imuGeneration) return
      val next = channel.newCall(LISTEN_IMU, CallOptions.DEFAULT).also { imuCall = it }
      next.start(object : ClientCall.Listener<ByteArray>() {
        private var lastAt = -200L
        override fun onMessage(message: ByteArray) {
          next.request(1)
          if (generation != imuGeneration) return
          val now = SystemClock.elapsedRealtime()
          if (now - lastAt < 200L) return
          val parsed = runCatching { ImuParser.parse(message) }.getOrNull() ?: return
          lastAt = now
          onSample(parsed)
        }
        override fun onClose(status: Status, trailers: Metadata) {
          val shouldRetry = synchronized(dispatchLock) {
            if (generation == imuGeneration && imuCall === next) {
              imuCall = null
              !closed.get() && !channel.isShutdown && isRetryableStreamStatus(status)
            } else {
              false
            }
          }
          if (shouldRetry) {
            runCatching {
              backgroundScheduler.schedule({ openImuStream(generation, onSample) }, STREAM_RETRY_MS, TimeUnit.MILLISECONDS)
            }
          }
        }
      }, Metadata().apply { if (lanDev) put(DEV_CLIENT, principal) })
      next.request(1)
      next.sendMessage(EMPTY)
      next.halfClose()
    }
  }

  fun stopImu() {
    synchronized(dispatchLock) {
      imuGeneration++
      imuCall?.cancel("stopped", null)
      imuCall = null
    }
  }

  fun startHistory(onSample: (Map<String, Any>) -> Unit) {
    val generation = synchronized(dispatchLock) {
      checkOpen()
      historyCall?.cancel("replaced", null)
      historyCall = null
      ++historyGeneration
    }
    openHistoryStream(generation, onSample)
  }

  private fun openHistoryStream(generation: Long, onSample: (Map<String, Any>) -> Unit) {
    synchronized(dispatchLock) {
      if (closed.get() || channel.isShutdown || generation != historyGeneration) return
      val next = channel.newCall(LISTEN_HISTORY, CallOptions.DEFAULT).also { historyCall = it }
      next.start(object : ClientCall.Listener<ByteArray>() {
        private var lastAt = -100L
        override fun onMessage(message: ByteArray) {
          next.request(1)
          if (generation != historyGeneration) return
          val now = SystemClock.elapsedRealtime()
          if (now - lastAt < 100L) return
          val parsed = runCatching { HistoryTelemetryParser.parse(message) }.getOrNull() ?: return
          lastAt = now
          onSample(parsed)
        }
        override fun onClose(status: Status, trailers: Metadata) {
          val shouldRetry = synchronized(dispatchLock) {
            if (generation == historyGeneration && historyCall === next) {
              historyCall = null
              !closed.get() && !channel.isShutdown && isRetryableStreamStatus(status)
            } else {
              false
            }
          }
          if (shouldRetry) {
            runCatching {
              backgroundScheduler.schedule({ openHistoryStream(generation, onSample) }, STREAM_RETRY_MS, TimeUnit.MILLISECONDS)
            }
          }
        }
      }, Metadata().apply { if (lanDev) put(DEV_CLIENT, principal) })
      next.request(1)
      next.sendMessage(EMPTY)
      next.halfClose()
    }
  }

  fun stopHistory() {
    synchronized(dispatchLock) {
      historyGeneration++
      historyCall?.cancel("stopped", null)
      historyCall = null
    }
  }

  private fun isRetryableStreamStatus(status: Status): Boolean = when (status.code) {
    Status.Code.OK, Status.Code.CANCELLED, Status.Code.UNIMPLEMENTED, Status.Code.PERMISSION_DENIED, Status.Code.UNAUTHENTICATED -> false
    else -> true
  }

  fun listGestures(): Map<String, Any> {
    checkOpen()
    val bytes = rpc("ListGestures", EMPTY)
    val gestures = try { GestureListParser.parse(bytes) } catch (_: Exception) { throw Failure("invalid_response") }
    return mapOf("gestures" to gestures)
  }

  fun playGesture(name: String, epoch: Long = captureEpoch()): Map<String, Any> =
    action("play-gesture", name, epoch)

  fun setZero(epoch: Long = captureEpoch()): Map<String, Any> =
    action("set-zero", null, epoch)

  fun clearMotorFault(jointIds: List<Int>? = null, epoch: Long = captureEpoch()): Map<String, Any> {
    if (jointIds != null) {
      try { ControlWire.clearFaultRequest(jointIds.toIntArray()) }
      catch (_: IllegalArgumentException) { throw Failure("config") }
    }
    val arg = jointIds?.takeIf { it.isNotEmpty() }?.joinToString(",")
    return action("clear-motor-fault", arg, epoch)
  }

  @Volatile private var lastKnownSpeedMode: String? = null

  fun getSpeedMode(): Map<String, Any> {
    checkOpen()
    val (bytes, headers) = rpcWithHeaders("GetSpeedMode", EMPTY)
    val mode = try { ControlWire.parseSpeedMode(bytes) } catch (_: Exception) { throw Failure("invalid_response") }
    lastKnownSpeedMode = mode
    return mapOf("speedMode" to mode) + parseSpeedLimitHeaders(headers)
  }

  fun setSpeedMode(mode: String, epoch: Long = captureEpoch()): Map<String, Any> =
    setSpeedLimit(mode, null, epoch)

  fun setSpeedLimit(mode: String, speedScale: Double? = null, epoch: Long = captureEpoch()): Map<String, Any> {
    checkOpen()
    requireEpoch(epoch)
    if (stopping.get()) throw Failure("busy")
    val normalized = mode.trim().lowercase()
    val payload = try { ControlWire.speedModeRequest(normalized) } catch (_: IllegalArgumentException) { throw Failure("config") }
    val validatedScale = speedScale?.let {
      if (!it.isFinite() || it < 0.099 || it > 1.001) throw Failure("config")
      it.coerceIn(0.10, 1.00)
    }
    val sameKnownMode = lastKnownSpeedMode != null && lastKnownSpeedMode == normalized
    val heldOwnLease = armed.get() || token.isNotEmpty() || (stopping.get() && !stopUnconfirmed)
    // Match JS classification 1:1: only a verified same-mode scale tweak preserves a live lease;
    // cross-mode switches (even with speedScale) or unknown-mode switches must release the lease first.
    if (heldOwnLease && (validatedScale == null || !sameKnownMode)) {
      interrupt()
    }
    if (normalized == "high" || validatedScale == null || !sameKnownMode) {
      val before = ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, epoch = epoch))
      if (normalized == "high" && (before.boolean("criticalMotorFault") || before["fsmKind"] == "damping")) {
        throw Failure("precondition")
      }
    }
    val extraHeaders = validatedScale?.let {
      mapOf(SPEED_SCALE_HEADER to String.format(java.util.Locale.US, "%.4f", it))
    }
    val (_, headers) = rpcWithHeaders("SetSpeedMode", payload, epoch = epoch, extraHeaders = extraHeaders)
    lastKnownSpeedMode = normalized
    principalVerified = !lanDev
    return status(epoch = epoch) + mapOf("speedMode" to normalized) + parseSpeedLimitHeaders(headers)
  }

  private fun parseSpeedLimitHeaders(headers: Metadata?): Map<String, Any> {
    if (headers == null) return emptyMap()
    val out = linkedMapOf<String, Any>()
    fun readDouble(key: Metadata.Key<String>, min: Double, max: Double): Double? {
      val raw = headers.get(key)?.trim() ?: return null
      val v = raw.toDoubleOrNull() ?: return null
      return if (v.isFinite() && v >= min && v <= max) v else null
    }
    val scale = readDouble(SPEED_SCALE_HEADER, 0.099, 1.001)?.coerceIn(0.10, 1.00)
    if (scale != null) {
      out["speedScale"] = scale
      out["serverScaleSupported"] = true
    }
    readDouble(NORMAL_VX_MAX_HEADER, 0.05, 10.0)?.let { out["normalVxMax"] = it }
    readDouble(HIGH_VX_MAX_HEADER, 0.05, 10.0)?.let { out["highVxMax"] = it }
    readDouble(HIGH_VX_REVERSE_MAX_HEADER, 0.05, 10.0)?.let { out["highVxReverseMax"] = it }
    readDouble(EFFECTIVE_VX_MAX_HEADER, 0.01, 10.0)?.let { out["effectiveVxMax"] = it }
    readDouble(EFFECTIVE_VY_MAX_HEADER, 0.01, 10.0)?.let { out["effectiveVyMax"] = it }
    readDouble(EFFECTIVE_YAW_MAX_HEADER, 0.01, 20.0)?.let { out["effectiveYawMax"] = it }
    return out
  }

  fun getBodyHeightStatus(): Map<String, Any> {
    checkOpen()
    val bytes = rpc("GetBodyHeightStatus", EMPTY)
    val bodyHeight = try { BodyHeightStatusParser.parse(bytes) } catch (_: Exception) { throw Failure("invalid_response") }
    return mapOf("bodyHeight" to bodyHeight)
  }

  fun setBodyHeight(heightM: Double, epoch: Long = captureEpoch()): Map<String, Any> {
    checkOpen()
    requireEpoch(epoch)
    if (stopping.get()) throw Failure("busy")
    val payload = try { ControlWire.bodyHeightCommand(heightM) } catch (_: IllegalArgumentException) { throw Failure("config") }
    interrupt()
    val before = ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, epoch = epoch))
    if (before["owner"] == "yunzhuo" || before.boolean("criticalMotorFault")
        || before["fsmKind"] == "transitioning" || before["fsmKind"] == "damping" || before.boolean("grpcLeaseActive")) throw Failure("precondition")
    val response = rpc("SetBodyHeight", payload, epoch = epoch)
    val bodyHeight = try { BodyHeightStatusParser.parse(response) } catch (_: Exception) { throw Failure("invalid_response") }
    principalVerified = !lanDev
    return status(epoch = epoch) + mapOf("bodyHeight" to bodyHeight)
  }

  fun recovery(action: String, epoch: Long? = null, recoveryEpoch: Long? = null): Map<String, Any> {
    val name = when (action) {
      "status" -> "GetStatus"
      "enter" -> "Enter"
      "enable" -> "Enable"
      "start" -> "Start"
      "cancel" -> "Cancel"
      "exit" -> "Exit"
      else -> throw Failure("config")
    }
    val deadlineMs = if (action == "status") 1200L else 3000L
    if (action == "enter") {
      if (armed.get() || token.isNotEmpty()) {
        interrupt()
      }
      val existingToken = recoverySessionToken
      if (existingToken.isNotEmpty()) {
        val currentRec = runCatching {
          RecoveryStatusParser.parseV1(recoveryRpc("GetStatus", EMPTY, 1200L, epoch = epoch, recoveryEpoch = recoveryEpoch))
        }.getOrNull()
        if (currentRec != null && currentRec.selected
            && currentRec.rawPhase == RecoveryStatusParser.PHASE_FAILED && currentRec.motorDisableConfirmed) {
          runCatching {
            recoveryRpc("Exit", ControlWire.recoverySessionRequest(existingToken), 2000L, epoch = epoch, recoveryEpoch = recoveryEpoch)
          }
          recoverySessionToken = ""
          recoveryOperationId = ""
        } else if (currentRec != null && !currentRec.selected) {
          recoverySessionToken = ""
          recoveryOperationId = ""
        }
      }
      val ctrlBefore = runCatching {
        ControlStatusParser.parse(rpc("GetControlStatus", EMPTY, 1200L, epoch = epoch))
      }.getOrNull()
      if (ctrlBefore != null && ctrlBefore["fsmKind"] == "grounded"
          && ctrlBefore.boolean("motorOutputEnabled") && ctrlBefore["owner"] != "yunzhuo") {
        runCatching { rpc("Disable", EMPTY, 2000L, epoch = epoch) }
      }
      val opId = "app-rec-${SystemClock.elapsedRealtime().coerceAtLeast(0L)}-${recoveryOpCounter.incrementAndGet()}"
      val requestBytes = try {
        ControlWire.recoveryActionRequest(opId, "")
      } catch (_: IllegalArgumentException) {
        throw Failure("config")
      }
      val rawBytes = recoveryRpc("Enter", requestBytes, deadlineMs, epoch = epoch, recoveryEpoch = recoveryEpoch)
      val parsed = try {
        RecoveryStatusParser.parseV1(rawBytes)
      } catch (_: RecoveryStatusParser.UnsupportedSchemaException) {
        throw Failure("unimplemented")
      } catch (_: java.io.IOException) {
        throw Failure("invalid_response")
      }
      if (parsed.selected) {
        if (parsed.sessionToken.isNotEmpty()) recoverySessionToken = parsed.sessionToken
        recoveryOperationId = parsed.operationId.ifEmpty { opId }
      } else {
        recoverySessionToken = ""
        recoveryOperationId = ""
      }
      return recoveryEnvelope(parsed.publicStatus)
    }

    if (action == "start") {
      val opId = recoveryOperationId.ifEmpty { "app-rec-${SystemClock.elapsedRealtime().coerceAtLeast(0L)}-${recoveryOpCounter.incrementAndGet()}" }
      val requestBytes = try {
        ControlWire.recoveryActionRequest(opId, recoverySessionToken)
      } catch (_: IllegalArgumentException) {
        throw Failure("config")
      }
      val rawBytes = recoveryRpc("Start", requestBytes, deadlineMs, epoch = epoch, recoveryEpoch = recoveryEpoch)
      val reply = try {
        RecoveryStatusParser.parseActionReply(rawBytes)
      } catch (_: RecoveryStatusParser.UnsupportedSchemaException) {
        throw Failure("unimplemented")
      } catch (_: java.io.IOException) {
        throw Failure("invalid_response")
      }
      if (reply.decision == RecoveryStatusParser.DECISION_REJECTED) {
        throw Failure("precondition")
      }
      return recoveryEnvelope(reply.toPublicStatus(true))
    }

    if (action == "cancel") {
      val tok = recoverySessionToken
      val opId = recoveryOperationId
      val requestBytes = try {
        ControlWire.recoveryActionRequest(opId, tok)
      } catch (_: IllegalArgumentException) {
        EMPTY
      }
      val rawBytes = recoveryRpc("Cancel", requestBytes, deadlineMs, epoch = epoch, recoveryEpoch = null)
      val reply = try {
        RecoveryStatusParser.parseActionReply(rawBytes)
      } catch (_: RecoveryStatusParser.UnsupportedSchemaException) {
        throw Failure("unimplemented")
      } catch (_: java.io.IOException) {
        throw Failure("invalid_response")
      }
      val latest = runCatching {
        RecoveryStatusParser.parseV1(recoveryRpc("GetStatus", EMPTY, 1200L, epoch = epoch, recoveryEpoch = null))
      }.getOrNull()
      if (latest != null && latest.selected && latest.rawPhase == RecoveryStatusParser.PHASE_FAILED
          && latest.motorDisableConfirmed && tok.isNotEmpty()) {
        val exited = runCatching {
          RecoveryStatusParser.parseV1(
            recoveryRpc("Exit", ControlWire.recoverySessionRequest(tok), 2000L, epoch = epoch, recoveryEpoch = null)
          )
        }.getOrNull()
        recoverySessionToken = ""
        recoveryOperationId = ""
        setRecoveryHeartbeat(false)
        if (exited != null) return recoveryEnvelope(exited.publicStatus)
      } else if (latest != null && !latest.selected) {
        recoverySessionToken = ""
        recoveryOperationId = ""
        setRecoveryHeartbeat(false)
      }
      return recoveryEnvelope(latest?.publicStatus ?: reply.toPublicStatus(false))
    }

    val requestBytes = when (action) {
      "status" -> EMPTY
      "enable", "exit" -> try {
        ControlWire.recoverySessionRequest(recoverySessionToken)
      } catch (_: IllegalArgumentException) {
        throw Failure("config")
      }
      else -> EMPTY
    }
    val rawBytes = recoveryRpc(
      name,
      requestBytes,
      deadlineMs,
      epoch = epoch,
      recoveryEpoch = recoveryEpoch,
    )
    val parsed = try {
      RecoveryStatusParser.parseV1(rawBytes)
    } catch (_: RecoveryStatusParser.UnsupportedSchemaException) {
      throw Failure("unimplemented")
    } catch (_: java.io.IOException) {
      throw Failure("invalid_response")
    }
    if (action == "exit" || !parsed.selected) {
      recoverySessionToken = ""
      recoveryOperationId = ""
      if (action == "exit") setRecoveryHeartbeat(false)
    }
    return recoveryEnvelope(parsed.publicStatus)
  }

  /**
   * Cancels an active recovery sequence after haltRecoveryOnly() without interrupting
   * an unrelated emergency stop or non-recovery control RPC. Releases any held control
   * lease/stopping flag only when actually present and not masked by an unconfirmed stop.
   */
  fun cancelRecovery(epoch: Long? = null): Map<String, Any> {
    if (epoch != null) requireEpoch(epoch)
    var recoveryResult: Map<String, Any>? = null
    var recoveryError: Exception? = null
    try {
      recoveryResult = recovery("cancel", epoch = epoch)
    } catch (error: Exception) {
      recoveryError = error
    }
    val needsControlRelease = armed.get() || token.isNotEmpty() || (stopping.get() && !stopUnconfirmed)
    if (recoveryError != null) {
      if (needsControlRelease && !emergencyStopping.get()) {
        val interruptError = runCatching { interrupt() }.exceptionOrNull()
        if (interruptError is Failure && interruptError.code == "stop_unconfirmed") {
          throw interruptError
        }
      }
      throw recoveryError
    }
    if (needsControlRelease && !emergencyStopping.get()) {
      interrupt()
    }
    return recoveryResult!!
  }

  fun setRecoveryHeartbeat(enabled: Boolean) {
    synchronized(dispatchLock) {
      recoveryHeartbeat?.cancel(false)
      recoveryHeartbeat = null
      recoveryHeartbeatBusy.set(false)
      if (!enabled || closed.get()) {
        lastRecoveryHeartbeatAt = 0L
        recoveryHeartbeatError = null
        return
      }
      recoveryHeartbeat = backgroundScheduler.scheduleAtFixedRate({
        if (closed.get() || !recoveryHeartbeatBusy.compareAndSet(false, true)) return@scheduleAtFixedRate
        try {
          recoveryRpc("Heartbeat", ControlWire.recoverySessionRequest(recoverySessionToken), 150)
          lastRecoveryHeartbeatAt = SystemClock.elapsedRealtime()
          recoveryHeartbeatError = null
        } catch (error: Exception) {
          val code = (error as? Failure)?.code ?: "unavailable"
          recoveryHeartbeatError = code
          if (code == "unimplemented") setRecoveryHeartbeat(false)
        } finally {
          recoveryHeartbeatBusy.set(false)
        }
      }, 0, 100, TimeUnit.MILLISECONDS)
    }
  }

  fun close() {
    setRecoveryHeartbeat(false)
    recoverySessionToken = ""
    recoveryOperationId = ""
    stopImu()
    stopHistory()
    haltImmediately()
    if (armed.get() || token.isNotEmpty() || (stopping.get() && !stopUnconfirmed)) {
      runCatching { interrupt() }
    }
    closed.set(true)
    watchdog.shutdownNow()
    backgroundScheduler.shutdownNow()
    channel.shutdownNow()
  }

  private fun envelope(status: Map<String, Any>): Map<String, Any> = mapOf(
    "sessionId" to id, "status" to status,
    "leaseActive" to (armed.get() && token.isNotEmpty() && status.boolean("grpcLeaseActive")),
    "principalVerified" to principalVerified,
    "leaseOwnerMatched" to leaseOwnerMatched,
    "transport" to if (lanDev) "grpc-lan" else "grpc-mtls"
  )

  private fun recoveryEnvelope(parsed: Map<String, Any>): Map<String, Any> {
    val fresh = lastRecoveryHeartbeatAt > 0L && SystemClock.elapsedRealtime() - lastRecoveryHeartbeatAt < 500L
    val value = linkedMapOf<String, Any>()
    value.putAll(parsed)
    value["heartbeatFresh"] = fresh
    recoveryHeartbeatError?.let { value["heartbeatError"] = it }
    return value
  }

  private fun recoveryRpc(name: String, request: ByteArray, deadline: Long, epoch: Long? = null, recoveryEpoch: Long? = null): ByteArray {
    checkOpen()
    val latch = CountDownLatch(1)
    val callClosed = AtomicBoolean(false)
    var body: ByteArray? = null
    var result = Status.UNKNOWN
    var duplicate = false
    val next = channel.newCall(recoveryMethod(name), CallOptions.DEFAULT.withDeadlineAfter(deadline, TimeUnit.MILLISECONDS))
    try {
      synchronized(dispatchLock) {
        checkOpen()
        if (epoch != null && epoch != cancellationEpoch.get()) throw Failure("cancelled")
        if (recoveryEpoch != null && recoveryEpoch != recoveryCancellationEpoch.get()) throw Failure("cancelled")
        recoveryCalls.add(next)
        next.start(object : ClientCall.Listener<ByteArray>() {
          override fun onMessage(message: ByteArray) { if (body != null) duplicate = true else body = message }
          override fun onClose(status: Status, trailers: Metadata) { result = status; callClosed.set(true); latch.countDown() }
        }, Metadata().apply { if (lanDev) put(DEV_CLIENT, principal) })
        next.request(2)
        next.sendMessage(request)
        next.halfClose()
      }
      if (!latch.await(deadline + 40, TimeUnit.MILLISECONDS)) throw Failure("timeout")
      if (!result.isOk) throw Failure(when (result.code) {
        Status.Code.UNAUTHENTICATED, Status.Code.PERMISSION_DENIED -> "unauthorized"
        Status.Code.FAILED_PRECONDITION, Status.Code.ABORTED -> "precondition"
        Status.Code.DEADLINE_EXCEEDED -> "timeout"
        Status.Code.CANCELLED -> "cancelled"
        Status.Code.UNIMPLEMENTED, Status.Code.NOT_FOUND -> "unimplemented"
        else -> "unavailable"
      })
      if (duplicate) throw Failure("invalid_response")
      if (epoch != null && epoch != cancellationEpoch.get()) throw Failure("cancelled")
      if (recoveryEpoch != null && recoveryEpoch != recoveryCancellationEpoch.get()) throw Failure("cancelled")
      return body ?: throw Failure("invalid_response")
    } finally {
      synchronized(dispatchLock) { recoveryCalls.remove(next) }
      if (!callClosed.get()) next.cancel("Recovery RPC finished", null)
    }
  }

  private fun readControlStatus(allowTransientRetry: Boolean, epoch: Long = cancellationEpoch.get()): ByteArray {
    if (!allowTransientRetry) return rpc("GetControlStatus", EMPTY, epoch = epoch)
    var lastError: Failure? = null
    for (attempt in 0..STATUS_RETRY_BACKOFFS_MS.size) {
      try {
        return rpc("GetControlStatus", EMPTY, STATUS_RETRY_DEADLINE_MS, epoch = epoch)
      } catch (error: Failure) {
        if (error.code != "unavailable" && error.code != "timeout") throw error
        lastError = error
        if (attempt >= STATUS_RETRY_BACKOFFS_MS.size) throw error
        if (closed.get() || channel.isShutdown || armed.get() || stopping.get() || epoch != cancellationEpoch.get()) {
          throw if (stopping.get() || epoch != cancellationEpoch.get()) Failure("cancelled") else error
        }
        try {
          Thread.sleep(STATUS_RETRY_BACKOFFS_MS[attempt])
        } catch (_: InterruptedException) {
          Thread.currentThread().interrupt()
          throw Failure("cancelled")
        }
        checkOpen()
        if (armed.get() || stopping.get() || epoch != cancellationEpoch.get()) {
          throw if (stopping.get() || epoch != cancellationEpoch.get()) Failure("cancelled") else error
        }
      }
    }
    throw lastError ?: Failure("unavailable")
  }

  private fun checkOpen() { if (closed.get() || channel.isShutdown) throw Failure("cancelled") }
  private fun Map<String, Any>.boolean(key: String) = this[key] == true
  private fun waitWireInterval(afterAck: Boolean = true) {
    val current = SystemClock.elapsedRealtime()
    // Send spacing alone cannot prevent network jitter from clustering arrivals at the server.
    val remaining = maxOf(MIN_WIRE_INTERVAL_MS - (current - lastWireAt),
      if (afterAck) MIN_WIRE_INTERVAL_MS - (current - lastWalkAckAt) else 0L)
    if (remaining > 0) Thread.sleep(remaining)
  }

  private fun rpc(name: String, request: ByteArray, deadline: Long = 3000, epoch: Long? = null, sampledAt: Long? = null): ByteArray =
    rpcWithHeaders(name, request, deadline, epoch, sampledAt, null).first

  private fun rpcWithHeaders(
    name: String,
    request: ByteArray,
    deadline: Long = 3000,
    epoch: Long? = null,
    sampledAt: Long? = null,
    extraHeaders: Map<Metadata.Key<String>, String>? = null,
  ): Pair<ByteArray, Metadata?> {
    checkOpen()
    val startedAt = SystemClock.elapsedRealtime()
    val latch = CountDownLatch(1)
    val callClosed = AtomicBoolean(false)
    var body: ByteArray? = null
    var responseHeaders: Metadata? = null
    var responseTrailers: Metadata? = null
    var result = Status.UNKNOWN
    var duplicate = false
    val headersAt = AtomicLong(-1)
    val messageAt = AtomicLong(-1)
    val next = channel.newCall(method(name), CallOptions.DEFAULT.withDeadlineAfter(deadline, TimeUnit.MILLISECONDS))
    try {
      synchronized(dispatchLock) {
        checkOpen()
        if (epoch != null && epoch != cancellationEpoch.get()) throw Failure("cancelled")
        if (sampledAt != null && !inputFresh(sampledAt)) throw Failure("stale_input")
        call = next
        next.start(object : ClientCall.Listener<ByteArray>() {
          override fun onHeaders(headers: Metadata) {
            headersAt.compareAndSet(-1, SystemClock.elapsedRealtime())
            responseHeaders = headers
          }
          override fun onMessage(message: ByteArray) {
            messageAt.compareAndSet(-1, SystemClock.elapsedRealtime())
            if (body != null) duplicate = true else body = message
          }
          override fun onClose(status: Status, trailers: Metadata) {
            responseTrailers = trailers
            result = status; callClosed.set(true); latch.countDown()
          }
        }, Metadata().apply {
          if (lanDev) put(DEV_CLIENT, principal)
          val heldToken = token
          if (heldToken.isNotEmpty() && name !in READ_ONLY_METHODS) {
            put(CONTROL_TOKEN_HEADER, heldToken)
            put(CLIENT_ID_HEADER, principal)
          }
          extraHeaders?.forEach { (k, v) -> put(k, v) }
        })
        next.request(2)
        next.sendMessage(request)
        next.halfClose()
        if (name == "WalkChecked") lastWireAt = SystemClock.elapsedRealtime()
      }
      if (!latch.await(deadline + 50, TimeUnit.MILLISECONDS)) {
        recordTimeout(name, startedAt, true, headersAt.get(), messageAt.get())
        throw Failure("timeout")
      }
      if (result.code == Status.Code.DEADLINE_EXCEEDED) recordTimeout(name, startedAt, false, headersAt.get(), messageAt.get())
      if (!result.isOk) throw Failure(when (result.code) {
        Status.Code.UNAUTHENTICATED, Status.Code.PERMISSION_DENIED -> "unauthorized"
        Status.Code.FAILED_PRECONDITION, Status.Code.ABORTED, Status.Code.NOT_FOUND, Status.Code.INVALID_ARGUMENT -> "precondition"
        Status.Code.DEADLINE_EXCEEDED -> "timeout"
        Status.Code.CANCELLED -> "cancelled"
        Status.Code.UNIMPLEMENTED -> "unimplemented"
        else -> "unavailable"
      })
      if (duplicate) throw Failure("invalid_response")
      if (epoch != null && epoch != cancellationEpoch.get()) throw Failure("cancelled")
      val mergedHeaders = when {
        responseHeaders != null && responseTrailers != null -> Metadata().apply {
          merge(responseHeaders!!)
          merge(responseTrailers!!)
        }
        else -> responseHeaders ?: responseTrailers
      }
      return (body ?: throw Failure("invalid_response")) to mergedHeaders
    } finally {
      synchronized(dispatchLock) { if (call === next) call = null }
      if (!callClosed.get()) next.cancel("Control RPC finished", null)
    }
  }

  private fun recordTimeout(name: String, startedAt: Long, latchExpired: Boolean, headersAt: Long, messageAt: Long) {
    runCatching {
      val method = if (name in allowedMethods) name else "unknown"
      val elapsed = (SystemClock.elapsedRealtime() - startedAt).coerceAtLeast(0L)
      val headersMs = if (headersAt >= startedAt) (headersAt - startedAt).toString() else "none"
      val messageMs = if (messageAt >= startedAt) (messageAt - startedAt).toString() else "none"
      System.err.println("DOSO_CONTROL_RPC_TIMEOUT method=$method elapsedMs=$elapsed source=${if (latchExpired) "latch" else "grpc_deadline"} headersMs=$headersMs messageMs=$messageMs")
    }
  }

  internal class Failure(val code: String) : Exception("Brainstem control failed")

  companion object {
    const val INPUT_MAX_AGE_MS = 150L
    const val MIN_WIRE_INTERVAL_MS = 20L
    const val MOTION_DEADLINE_MS = 220L
    const val RELEASE_DEADLINE_MS = 900L
    private const val RELEASE_RETRY_BACKOFF_MS = 80L
    private const val STATUS_RETRY_DEADLINE_MS = 1_400L
    private val STATUS_RETRY_BACKOFFS_MS = longArrayOf(120L, 280L)
    private const val STREAM_RETRY_MS = 1_500L
    private const val STAND_RECOVERY_POLL_MS = 100L
    private const val STAND_RECOVERY_TIMEOUT_MS = 4_000L
    private const val DAMP_CONFIRM_POLL_MS = 100L
    private const val DAMP_CONFIRM_TIMEOUT_MS = 4_500L
    private val DEV_CLIENT = Metadata.Key.of("x-doso-dev-client", Metadata.ASCII_STRING_MARSHALLER)
    private val CONTROL_TOKEN_HEADER = Metadata.Key.of("x-control-token", Metadata.ASCII_STRING_MARSHALLER)
    private val CLIENT_ID_HEADER = Metadata.Key.of("x-client-id", Metadata.ASCII_STRING_MARSHALLER)
    private val SPEED_SCALE_HEADER = Metadata.Key.of("x-doso-speed-scale", Metadata.ASCII_STRING_MARSHALLER)
    private val NORMAL_VX_MAX_HEADER = Metadata.Key.of("x-doso-normal-vx-max", Metadata.ASCII_STRING_MARSHALLER)
    private val HIGH_VX_MAX_HEADER = Metadata.Key.of("x-doso-high-vx-max", Metadata.ASCII_STRING_MARSHALLER)
    private val HIGH_VX_REVERSE_MAX_HEADER = Metadata.Key.of("x-doso-high-vx-reverse-max", Metadata.ASCII_STRING_MARSHALLER)
    private val EFFECTIVE_VX_MAX_HEADER = Metadata.Key.of("x-doso-effective-vx-max", Metadata.ASCII_STRING_MARSHALLER)
    private val EFFECTIVE_VY_MAX_HEADER = Metadata.Key.of("x-doso-effective-vy-max", Metadata.ASCII_STRING_MARSHALLER)
    private val EFFECTIVE_YAW_MAX_HEADER = Metadata.Key.of("x-doso-effective-yaw-max", Metadata.ASCII_STRING_MARSHALLER)
    private val READ_ONLY_METHODS = setOf("GetControlStatus", "GetProfile", "ListGestures", "GetSpeedMode", "GetBodyHeightStatus")
    private val EMPTY = byteArrayOf()
    private val RAW_REQUEST_MARSHALLER = object : MethodDescriptor.Marshaller<ByteArray> {
      override fun stream(value: ByteArray): InputStream = ByteArrayInputStream(value)
      override fun parse(stream: InputStream): ByteArray = throw UnsupportedOperationException()
    }
    private val EMPTY_REQUEST_MARSHALLER = object : MethodDescriptor.Marshaller<ByteArray> {
      override fun stream(value: ByteArray): InputStream = ByteArrayInputStream(EMPTY)
      override fun parse(stream: InputStream): ByteArray = throw UnsupportedOperationException()
    }
    private val CONTROL_RESPONSE_MARSHALLER = object : MethodDescriptor.Marshaller<ByteArray> {
      override fun stream(value: ByteArray): InputStream = throw UnsupportedOperationException()
      override fun parse(stream: InputStream): ByteArray = ControlStatusParser.readBounded(stream)
    }
    private val RECOVERY_RESPONSE_MARSHALLER = object : MethodDescriptor.Marshaller<ByteArray> {
      override fun stream(value: ByteArray): InputStream = throw UnsupportedOperationException()
      override fun parse(stream: InputStream): ByteArray = RecoveryStatusParser.readBounded(stream)
    }
    private val LISTEN_IMU: MethodDescriptor<ByteArray, ByteArray> = MethodDescriptor.newBuilder<ByteArray, ByteArray>()
      .setType(MethodDescriptor.MethodType.SERVER_STREAMING)
      .setFullMethodName("brainstem.api.v1.RobotControl/ListenImu")
      .setRequestMarshaller(RAW_REQUEST_MARSHALLER)
      .setResponseMarshaller(object : MethodDescriptor.Marshaller<ByteArray> {
        override fun stream(value: ByteArray): InputStream = throw UnsupportedOperationException()
        override fun parse(stream: InputStream): ByteArray = ImuParser.readBounded(stream)
      }).build()
    private val LISTEN_HISTORY: MethodDescriptor<ByteArray, ByteArray> = MethodDescriptor.newBuilder<ByteArray, ByteArray>()
      .setType(MethodDescriptor.MethodType.SERVER_STREAMING)
      .setFullMethodName("brainstem.api.v1.RobotControl/ListenHistory")
      .setRequestMarshaller(RAW_REQUEST_MARSHALLER)
      .setResponseMarshaller(object : MethodDescriptor.Marshaller<ByteArray> {
        override fun stream(value: ByteArray): InputStream = throw UnsupportedOperationException()
        override fun parse(stream: InputStream): ByteArray = HistoryTelemetryParser.readBounded(stream)
      }).build()
    private val allowedMethods = setOf("GetControlStatus", "GetProfile", "AcquireControl", "RenewControlLease",
      "ReleaseControl", "WalkChecked", "Enable", "Disable", "Damp", "StandUp", "SitDown", "SwitchProfile",
      "SetZero", "ClearMotorFault", "PlayGesture", "ListGestures", "SetSpeedMode", "GetSpeedMode",
      "GetBodyHeightStatus", "SetBodyHeight")
    // Pre-built static descriptors avoid allocating MethodDescriptor + Marshallers on every 50Hz WalkChecked RPC.
    private val CONTROL_METHODS: Map<String, MethodDescriptor<ByteArray, ByteArray>> = allowedMethods.associateWith { name ->
      MethodDescriptor.newBuilder<ByteArray, ByteArray>()
        .setType(MethodDescriptor.MethodType.UNARY)
        .setFullMethodName("brainstem.api.v1.RobotControl/$name")
        .setRequestMarshaller(RAW_REQUEST_MARSHALLER)
        .setResponseMarshaller(CONTROL_RESPONSE_MARSHALLER)
        .build()
    }
    private val RECOVERY_METHODS: Map<String, MethodDescriptor<ByteArray, ByteArray>> =
      setOf("GetStatus", "Enter", "Enable", "Heartbeat", "Start", "Cancel", "Exit").associateWith { name ->
        MethodDescriptor.newBuilder<ByteArray, ByteArray>()
          .setType(MethodDescriptor.MethodType.UNARY)
          .setFullMethodName("brainstem.api.v1.RobotRecovery/$name")
          .setRequestMarshaller(RAW_REQUEST_MARSHALLER)
          .setResponseMarshaller(RECOVERY_RESPONSE_MARSHALLER)
          .build()
      }
    private fun recoveryMethod(name: String): MethodDescriptor<ByteArray, ByteArray> =
      RECOVERY_METHODS[name] ?: throw Failure("config")
    private fun method(name: String): MethodDescriptor<ByteArray, ByteArray> =
      CONTROL_METHODS[name] ?: throw Failure("config")
  }
}
