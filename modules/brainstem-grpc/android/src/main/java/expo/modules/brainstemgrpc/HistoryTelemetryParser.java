package expo.modules.brainstemgrpc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Bounded, read-only projection of brainstem.api.v1.History for live HUD speed telemetry.
 * Extracts only gyroscope yaw, active walk command, wheel joint velocities [12..15], and timestamp;
 * skips heavy policy matrices and debug observation buffers without allocating them.
 */
public final class HistoryTelemetryParser {
  public static final int MAX_BYTES = 32 * 1024;
  private static final double GYRO_LIMIT = 1000.0;
  private static final double WALK_LIMIT = 25.0;
  private static final double WHEEL_VEL_LIMIT = 200.0;

  private HistoryTelemetryParser() {}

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

  public static Map<String, Object> parse(byte[] bytes) throws IOException {
    if (bytes == null || bytes.length > MAX_BYTES) throw invalid();
    Reader reader = new Reader(bytes, 0, bytes.length);
    Double gyroZ = null;
    String commandKind = "unknown";
    double walkX = 0, walkY = 0, walkZ = 0;
    boolean hasWalk = false;
    double[] wheelVelocities = null;
    Long timestampMs = null;
    int seen = 0;

    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      if (field == 1 || field == 3 || field == 5 || field == 8) {
        int flag = 1 << field;
        if ((seen & flag) != 0) throw invalid();
        seen |= flag;
        if (wire != 2) throw invalid();
      }
      switch (field) {
        case 1: {
          double[] gyro = vector3(reader.message(), GYRO_LIMIT);
          gyroZ = gyro[2];
          break;
        }
        case 3: {
          CommandResult cmd = parseCommand(reader.message());
          commandKind = cmd.kind;
          if (cmd.hasWalk) {
            hasWalk = true;
            walkX = cmd.walkX;
            walkY = cmd.walkY;
            walkZ = cmd.walkZ;
          }
          break;
        }
        case 5: {
          wheelVelocities = parseWheelVelocities(reader.message());
          break;
        }
        case 8: {
          timestampMs = durationMs(reader.message());
          break;
        }
        default:
          reader.skip(wire);
          break;
      }
    }

    Map<String, Object> result = new LinkedHashMap<>();
    result.put("commandKind", commandKind);
    result.put("walkX", hasWalk ? walkX : 0.0);
    result.put("walkY", hasWalk ? walkY : 0.0);
    result.put("walkZ", hasWalk ? walkZ : 0.0);
    if (wheelVelocities != null) {
      result.put("wheelFr", wheelVelocities[0]);
      result.put("wheelFl", wheelVelocities[1]);
      result.put("wheelRr", wheelVelocities[2]);
      result.put("wheelRl", wheelVelocities[3]);
    }
    if (gyroZ != null) result.put("gyroZ", gyroZ);
    if (timestampMs != null) result.put("timestampMs", timestampMs);
    return result;
  }

  private static final class CommandResult {
    String kind = "unknown";
    boolean hasWalk = false;
    double walkX = 0, walkY = 0, walkZ = 0;
  }

  private static CommandResult parseCommand(Reader reader) throws IOException {
    CommandResult out = new CommandResult();
    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      switch (field) {
        case 1:
          if (wire != 2) throw invalid();
          reader.skip(wire);
          out.kind = "idle";
          out.hasWalk = false;
          break;
        case 2:
          if (wire != 2) throw invalid();
          reader.skip(wire);
          out.kind = "stand_up";
          out.hasWalk = false;
          break;
        case 3:
          if (wire != 2) throw invalid();
          reader.skip(wire);
          out.kind = "sit_down";
          out.hasWalk = false;
          break;
        case 4: {
          if (wire != 2) throw invalid();
          double[] walk = vector3(reader.message(), WALK_LIMIT);
          out.kind = "walk";
          out.hasWalk = true;
          out.walkX = walk[0];
          out.walkY = walk[1];
          out.walkZ = walk[2];
          break;
        }
        case 5:
          if (wire != 2) throw invalid();
          reader.skip(wire);
          out.kind = "damp";
          out.hasWalk = false;
          break;
        default:
          reader.skip(wire);
          break;
      }
    }
    return out;
  }

  private static double[] parseWheelVelocities(Reader reader) throws IOException {
    List<Double> values = new ArrayList<>(16);
    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      if (field != 1) {
        reader.skip(wire);
        continue;
      }
      if (wire == 1) {
        if (values.size() >= 32) throw invalid();
        values.add(reader.fixed64(WHEEL_VEL_LIMIT));
      } else if (wire == 2) {
        int size = reader.length();
        if (size % 8 != 0) throw invalid();
        int count = size / 8;
        if (values.size() + count > 32) throw invalid();
        for (int i = 0; i < count; i++) {
          values.add(reader.fixed64(WHEEL_VEL_LIMIT));
        }
      } else {
        throw invalid();
      }
    }
    if (values.size() < 16) return null;
    return new double[] {
      values.get(12),
      values.get(13),
      values.get(14),
      values.get(15),
    };
  }

  private static double[] vector3(Reader reader, double limit) throws IOException {
    boolean seenX = false, seenY = false, seenZ = false;
    double x = 0, y = 0, z = 0;
    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      if (field < 1 || field > 3) {
        reader.skip(wire);
        continue;
      }
      if (wire != 1) throw invalid();
      double value = reader.fixed64(limit);
      if (field == 1) { if (seenX) throw invalid(); seenX = true; x = value; }
      else if (field == 2) { if (seenY) throw invalid(); seenY = true; y = value; }
      else { if (seenZ) throw invalid(); seenZ = true; z = value; }
    }
    return new double[] { x, y, z };
  }

  private static long durationMs(Reader reader) throws IOException {
    boolean seenSeconds = false, seenNanos = false;
    long seconds = 0;
    int nanos = 0;
    while (reader.hasNext()) {
      int tag = reader.tag();
      int field = tag >>> 3;
      int wire = tag & 7;
      if (field == 1) {
        if (wire != 0 || seenSeconds) throw invalid();
        seenSeconds = true;
        seconds = reader.varint();
        if (seconds < 0 || seconds > 1_000_000_000_000L) throw invalid();
      } else if (field == 2) {
        if (wire != 0 || seenNanos) throw invalid();
        seenNanos = true;
        long raw = reader.varint();
        if (raw < 0 || raw > 999_999_999L) throw invalid();
        nanos = (int) raw;
      } else {
        reader.skip(wire);
      }
    }
    return seconds * 1000L + nanos / 1_000_000L;
  }

  private static IOException invalid() { return new IOException("Invalid history telemetry response"); }

  private static final class Reader {
    private final byte[] bytes;
    private int pos;
    private final int end;

    Reader(byte[] bytes, int start, int end) {
      this.bytes = bytes;
      this.pos = start;
      this.end = end;
    }

    boolean hasNext() { return pos < end; }

    long varint() throws IOException {
      long result = 0;
      for (int i = 0; i < 10; i++) {
        if (pos >= end) throw invalid();
        int b = bytes[pos++] & 255;
        if (i == 9 && b > 1) throw invalid();
        result |= (long) (b & 127) << (7 * i);
        if ((b & 128) == 0) return result;
      }
      throw invalid();
    }

    int tag() throws IOException {
      long value = varint();
      if ((value >>> 3) == 0 || (value >>> 3) > 0x1fffffffL) throw invalid();
      return (int) value;
    }

    int length() throws IOException {
      long value = varint();
      if (value < 0 || value > end - pos) throw invalid();
      return (int) value;
    }

    Reader message() throws IOException {
      int size = length();
      Reader nested = new Reader(bytes, pos, pos + size);
      pos += size;
      return nested;
    }

    double fixed64(double limit) throws IOException {
      if (pos + 8 > end) throw invalid();
      double value = ByteBuffer.wrap(bytes, pos, 8).order(ByteOrder.LITTLE_ENDIAN).getDouble();
      pos += 8;
      if (!Double.isFinite(value) || Math.abs(value) > limit) throw invalid();
      return value;
    }

    void advance(int count) throws IOException {
      if (count < 0 || count > end - pos) throw invalid();
      pos += count;
    }

    void skip(int wire) throws IOException {
      switch (wire) {
        case 0: varint(); break;
        case 1: advance(8); break;
        case 2: advance(length()); break;
        case 5: advance(4); break;
        default: throw invalid();
      }
    }
  }
}
