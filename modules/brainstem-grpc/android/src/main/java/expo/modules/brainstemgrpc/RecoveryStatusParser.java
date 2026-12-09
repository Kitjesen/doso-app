package expo.modules.brainstemgrpc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Bounded projection of canonical BrainStem v1 RobotRecovery wire messages
 * (RecoveryStatus and RecoveryActionReply). Credentials (session_token) stay native-only.
 */
public final class RecoveryStatusParser {
  public static final class UnsupportedSchemaException extends IOException {
    UnsupportedSchemaException() { super("Unsupported recovery response"); }
  }
  public static final int MAX_BYTES = 4096;
  public static final int AVAILABILITY_UNKNOWN = 0;
  public static final int AVAILABILITY_UNAVAILABLE = 1;
  public static final int AVAILABILITY_AVAILABLE = 2;

  public static final int PHASE_UNKNOWN = 0;
  public static final int PHASE_DISABLED = 1;
  public static final int PHASE_PREPARING = 2;
  public static final int PHASE_WAITING = 3;
  public static final int PHASE_RECOVERING = 4;
  public static final int PHASE_BALANCED = 5;
  public static final int PHASE_LOWERING = 6;
  public static final int PHASE_PRONE_HOLD = 7;
  public static final int PHASE_STAND_UP = 8;
  public static final int PHASE_STANDING = 9;
  public static final int PHASE_SIT_DOWN = 10;
  public static final int PHASE_GROUNDED = 11;
  public static final int PHASE_FAILED = 12;

  public static final int DECISION_UNKNOWN = 0;
  public static final int DECISION_ACCEPTED = 1;
  public static final int DECISION_REJECTED = 2;

  public static final class ParsedStatus {
    public final Map<String, Object> publicStatus;
    public final int availability;
    public final int rawPhase;
    public final String operationId;
    public final String unavailableReason;
    public final boolean selected;
    public final String sessionToken;
    public final boolean motorDisableConfirmed;

    ParsedStatus(
        Map<String, Object> publicStatus,
        int availability,
        int rawPhase,
        String operationId,
        String unavailableReason,
        boolean selected,
        String sessionToken,
        boolean motorDisableConfirmed) {
      this.publicStatus = publicStatus;
      this.availability = availability;
      this.rawPhase = rawPhase;
      this.operationId = operationId;
      this.unavailableReason = unavailableReason;
      this.selected = selected;
      this.sessionToken = sessionToken;
      this.motorDisableConfirmed = motorDisableConfirmed;
    }
  }

  public static final class ActionReply {
    public final String operationId;
    public final int decision;
    public final int rawPhase;
    public final String reason;

    ActionReply(String operationId, int decision, int rawPhase, String reason) {
      this.operationId = operationId;
      this.decision = decision;
      this.rawPhase = rawPhase;
      this.reason = reason;
    }

    public Map<String, Object> toPublicStatus(boolean selected) {
      return buildPublicStatus(
          AVAILABILITY_AVAILABLE,
          rawPhase,
          decision == DECISION_REJECTED ? reason : "",
          selected);
    }
  }

  private RecoveryStatusParser() {}

  public static byte[] readBounded(InputStream input) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    byte[] chunk = new byte[1024];
    int count;
    while ((count = input.read(chunk)) != -1) {
      if (count == 0 || out.size() + count > MAX_BYTES) throw invalid();
      out.write(chunk, 0, count);
    }
    return out.toByteArray();
  }

  public static String mapPhase(int rawPhase, boolean selected) {
    switch (rawPhase) {
      case PHASE_UNKNOWN:
        return "unspecified";
      case PHASE_DISABLED:
        return "absent";
      case PHASE_PREPARING:
        return "selected";
      case PHASE_WAITING:
        return "enabled";
      case PHASE_RECOVERING:
      case PHASE_BALANCED:
      case PHASE_LOWERING:
      case PHASE_PRONE_HOLD:
      case PHASE_STAND_UP:
        return "getting-up";
      case PHASE_STANDING:
        return "stable-stand";
      case PHASE_SIT_DOWN:
        return "exiting";
      case PHASE_GROUNDED:
      case PHASE_FAILED:
        return selected ? "exiting" : "absent";
      default:
        return "unspecified";
    }
  }

  private static Map<String, Object> buildPublicStatus(
      int availability, int rawPhase, String unavailableReason, boolean selected) {
    boolean emptyDefaults = availability == AVAILABILITY_UNKNOWN
        && rawPhase == PHASE_UNKNOWN
        && !selected
        && unavailableReason.isEmpty();
    boolean notConfigured = "recovery_not_configured".equals(unavailableReason);
    boolean modelConfigured = !emptyDefaults && !notConfigured
        && (availability == AVAILABILITY_AVAILABLE || selected || !unavailableReason.isEmpty() || rawPhase >= PHASE_DISABLED);
    boolean enableSequenceVerified = modelConfigured;
    boolean stableStand = rawPhase == PHASE_STANDING;
    boolean locomotionAvailable = rawPhase == PHASE_STANDING;
    String reason = "none";
    String detail = "";
    if (notConfigured) {
      reason = "model-not-configured";
      detail = "";
    } else if ("requires_grounded_and_idle".equals(unavailableReason)) {
      reason = "precondition";
      detail = "requires_grounded_and_idle";
    } else if (availability == AVAILABILITY_UNAVAILABLE && !selected) {
      reason = "unavailable";
      detail = unavailableReason;
    } else if (!unavailableReason.isEmpty()) {
      reason = "precondition";
      detail = unavailableReason;
    } else if (rawPhase == PHASE_FAILED) {
      reason = "precondition";
      detail = "摔倒恢复已中断";
    }

    Map<String, Object> result = new LinkedHashMap<>();
    result.put("phase", mapPhase(rawPhase, selected));
    result.put("sessionSelected", selected);
    result.put("modelConfigured", modelConfigured);
    result.put("enableSequenceVerified", enableSequenceVerified);
    result.put("stableStand", stableStand);
    result.put("locomotionAvailable", locomotionAvailable);
    result.put("activeModeId", selected ? "recovery" : "");
    result.put("reason", reason);
    result.put("detail", detail);
    return result;
  }

  /** Parses canonical BrainStem v1 RecoveryStatus, keeping session_token on ParsedStatus only. */
  public static ParsedStatus parseV1(byte[] bytes) throws IOException {
    if (bytes == null || bytes.length > MAX_BYTES) throw invalid();
    Reader reader = new Reader(bytes);
    int availability = AVAILABILITY_UNKNOWN;
    int rawPhase = PHASE_UNKNOWN;
    String operationId = "";
    String unavailableReason = "";
    boolean selected = false;
    String sessionToken = "";
    boolean motorDisableConfirmed = false;
    int seen = 0;
    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      if (field >= 1 && field <= 7) {
        int flag = 1 << field;
        if ((seen & flag) != 0) throw invalid();
        seen |= flag;
      }
      if (field == 1) availability = reader.enumValue(wire, AVAILABILITY_AVAILABLE);
      else if (field == 2) rawPhase = reader.enumValue(wire, PHASE_FAILED);
      else if (field == 3) {
        if (wire == 0) throw unsupported();
        operationId = reader.text(wire, 128);
      } else if (field == 4) {
        if (wire == 0) throw unsupported();
        unavailableReason = reader.text(wire, 200);
      } else if (field == 5) {
        selected = reader.bool(wire);
      } else if (field == 6) {
        if (wire == 0) throw unsupported();
        sessionToken = reader.text(wire, 512);
      } else if (field == 7) {
        if (wire == 2) throw unsupported();
        motorDisableConfirmed = reader.bool(wire);
      } else {
        reader.skip(wire);
      }
    }
    Map<String, Object> publicStatus = buildPublicStatus(availability, rawPhase, unavailableReason, selected);
    return new ParsedStatus(
        publicStatus,
        availability,
        rawPhase,
        operationId,
        unavailableReason,
        selected,
        sessionToken,
        motorDisableConfirmed);
  }

  /** Parses canonical BrainStem v1 RecoveryStatus into the public map (never includes session_token). */
  public static Map<String, Object> parse(byte[] bytes) throws IOException {
    return parseV1(bytes).publicStatus;
  }

  /** Parses canonical BrainStem v1 RecoveryActionReply (returned by Start and Cancel). */
  public static ActionReply parseActionReply(byte[] bytes) throws IOException {
    if (bytes == null || bytes.length > MAX_BYTES) throw invalid();
    Reader reader = new Reader(bytes);
    String operationId = "";
    int decision = DECISION_UNKNOWN;
    int rawPhase = PHASE_UNKNOWN;
    String reason = "";
    int seen = 0;
    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      if (field >= 1 && field <= 4) {
        int flag = 1 << field;
        if ((seen & flag) != 0) throw invalid();
        seen |= flag;
      }
      if (field == 1) operationId = reader.text(wire, 128);
      else if (field == 2) decision = reader.enumValue(wire, DECISION_REJECTED);
      else if (field == 3) rawPhase = reader.enumValue(wire, PHASE_FAILED);
      else if (field == 4) reason = reader.text(wire, 200);
      else reader.skip(wire);
    }
    return new ActionReply(operationId, decision, rawPhase, reason);
  }

  private static IOException invalid() { return new IOException("Invalid recovery response"); }
  private static UnsupportedSchemaException unsupported() { return new UnsupportedSchemaException(); }

  private static final class Reader {
    private final byte[] bytes;
    private int pos;
    Reader(byte[] bytes) { this.bytes = bytes; }
    boolean hasNext() { return pos < bytes.length; }
    long varint() throws IOException {
      long result = 0;
      for (int i = 0; i < 10; i++) {
        if (pos >= bytes.length) throw invalid();
        int b = bytes[pos++] & 255;
        if (i == 9 && b > 1) throw invalid();
        result |= (long) (b & 127) << (7 * i);
        if ((b & 128) == 0) return result;
      }
      throw invalid();
    }
    int tag() throws IOException {
      long value = varint();
      if (value <= 0 || value > Integer.MAX_VALUE) throw invalid();
      int tag = (int) value;
      if ((tag >>> 3) == 0) throw invalid();
      return tag;
    }
    int enumValue(int wire, int max) throws IOException {
      if (wire != 0) throw invalid();
      long value = varint();
      if (value < 0 || value > max) throw invalid();
      return (int) value;
    }
    boolean bool(int wire) throws IOException {
      if (wire != 0) throw invalid();
      long value = varint();
      if (value != 0 && value != 1) throw invalid();
      return value == 1;
    }
    String text(int wire, int max) throws IOException {
      if (wire != 2) throw invalid();
      long length = varint();
      if (length < 0 || length > max || pos + length > bytes.length) throw invalid();
      try {
        String value = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes, pos, (int) length))
            .toString();
        pos += (int) length;
        if (value.indexOf('\0') >= 0) throw invalid();
        return value;
      } catch (CharacterCodingException error) {
        throw invalid();
      }
    }
    void skip(int wire) throws IOException {
      if (wire == 0) { varint(); return; }
      if (wire == 1) { if (pos + 8 > bytes.length) throw invalid(); pos += 8; return; }
      if (wire == 2) {
        long length = varint();
        if (length < 0 || pos + length > bytes.length) throw invalid();
        pos += (int) length;
        return;
      }
      if (wire == 5) { if (pos + 4 > bytes.length) throw invalid(); pos += 4; return; }
      throw invalid();
    }
  }
}
