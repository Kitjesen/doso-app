package expo.modules.brainstemgrpc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Map;

/** Standalone JVM checks for HistoryTelemetryParser protobuf decoding and bounds. */
public final class HistoryTelemetryParserTest {
  public static void main(String[] args) throws Exception {
    // 1. Empty proto3 message defaults cleanly.
    Map<String, Object> empty = HistoryTelemetryParser.parse(new byte[0]);
    require("unknown".equals(empty.get("commandKind")), "empty commandKind");
    require(close((Double) empty.get("walkX"), 0.0), "empty walkX");
    require(!empty.containsKey("wheelFr"), "empty omits wheel velocities");

    // 2. Full History frame with packed Matrix4 joint_velocity (16 doubles), walk command, gyro, timestamp, and 285-double observation.
    double[] velocities = new double[16];
    velocities[12] = 10.75;
    velocities[13] = -10.75;
    velocities[14] = 10.50;
    velocities[15] = -10.50;
    byte[] walkVec = concat(fieldDouble(1, 1.0), fieldDouble(2, -0.25), fieldDouble(3, 0.4));
    byte[] cmdWalk = fieldBytes(4, walkVec);
    byte[] gyroVec = concat(fieldDouble(1, 0.01), fieldDouble(2, -0.02), fieldDouble(3, 0.35));
    byte[] packedJointVel = fieldBytes(1, packDoubles(velocities));
    byte[] duration = concat(fieldVarint(1, 12), fieldVarint(2, 500_000_000));
    byte[] bigObservation = fieldBytes(11, packDoubles(new double[285]));
    byte[] fullFrame = concat(
      fieldBytes(1, gyroVec),
      fieldBytes(3, cmdWalk),
      fieldBytes(5, packedJointVel),
      fieldBytes(8, duration),
      bigObservation
    );
    Map<String, Object> parsed = HistoryTelemetryParser.parse(fullFrame);
    require("walk".equals(parsed.get("commandKind")), "walk commandKind");
    require(close((Double) parsed.get("walkX"), 1.0), "walkX");
    require(close((Double) parsed.get("walkY"), -0.25), "walkY");
    require(close((Double) parsed.get("walkZ"), 0.4), "walkZ");
    require(close((Double) parsed.get("wheelFr"), 10.75), "wheelFr");
    require(close((Double) parsed.get("wheelFl"), -10.75), "wheelFl");
    require(close((Double) parsed.get("wheelRr"), 10.50), "wheelRr");
    require(close((Double) parsed.get("wheelRl"), -10.50), "wheelRl");
    require(close((Double) parsed.get("gyroZ"), 0.35), "gyroZ");
    require(Long.valueOf(12500L).equals(parsed.get("timestampMs")), "timestampMs");

    // 3. Unpacked repeated double Matrix4 + Damp command (field 5).
    ByteArrayOutputStream unpacked = new ByteArrayOutputStream();
    for (double v : velocities) unpacked.write(fieldDouble(1, v));
    byte[] dampFrame = concat(
      fieldBytes(3, fieldBytes(5, new byte[0])),
      fieldBytes(5, unpacked.toByteArray())
    );
    Map<String, Object> parsedDamp = HistoryTelemetryParser.parse(dampFrame);
    require("damp".equals(parsedDamp.get("commandKind")), "damp commandKind");
    require(close((Double) parsedDamp.get("walkX"), 0.0), "damp walkX is zero");
    require(close((Double) parsedDamp.get("wheelFr"), 10.75), "unpacked wheelFr");

    // 4. Rejects non-finite / out-of-range values and oversized payloads.
    byte[] badWalk = fieldBytes(3, fieldBytes(4, fieldDouble(1, Double.NaN)));
    expectInvalid(badWalk, "NaN walk");
    expectInvalid(new byte[HistoryTelemetryParser.MAX_BYTES + 1], "oversized frame");

    System.out.println("PASS: history telemetry parser packed/unpacked matrices, walk/damp commands and bounds");
  }

  private static void expectInvalid(byte[] bytes, String label) {
    try {
      HistoryTelemetryParser.parse(bytes);
      throw new AssertionError("Expected IOException for " + label);
    } catch (IOException expected) {
      // Expected fail-closed behavior.
    }
  }

  private static void require(boolean condition, String label) {
    if (!condition) throw new AssertionError("Assertion failed: " + label);
  }

  private static boolean close(Double a, double b) {
    return a != null && Math.abs(a - b) < 1e-6;
  }

  private static byte[] concat(byte[]... parts) throws IOException {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    for (byte[] p : parts) out.write(p);
    return out.toByteArray();
  }

  private static byte[] varint(long value) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    long v = value;
    while (true) {
      if ((v & ~0x7fL) == 0) {
        out.write((int) v);
        return out.toByteArray();
      }
      out.write((int) ((v & 0x7fL) | 0x80L));
      v >>>= 7;
    }
  }

  private static byte[] fieldVarint(int field, long value) throws IOException {
    return concat(varint(((long) field << 3)), varint(value));
  }

  private static byte[] fieldBytes(int field, byte[] body) throws IOException {
    return concat(varint(((long) field << 3) | 2), varint(body.length), body);
  }

  private static byte[] fieldDouble(int field, double value) throws IOException {
    byte[] raw = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putDouble(value).array();
    return concat(varint(((long) field << 3) | 1), raw);
  }

  private static byte[] packDoubles(double[] values) {
    ByteBuffer buf = ByteBuffer.allocate(values.length * 8).order(ByteOrder.LITTLE_ENDIAN);
    for (double v : values) buf.putDouble(v);
    return buf.array();
  }
}
