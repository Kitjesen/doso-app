package expo.modules.brainstemgrpc;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

public final class DiagnosticsParserTest {
  private static void check(boolean condition, String message) {
    if (!condition) throw new AssertionError(message);
  }

  private static void varint(ByteArrayOutputStream out, long value) {
    while ((value & ~0x7fL) != 0) { out.write((int) (value & 0x7f) | 0x80); value >>>= 7; }
    out.write((int) value);
  }

  private static void fieldDouble(ByteArrayOutputStream out, int number, double value) {
    out.write(number << 3 | 1);
    byte[] bytes = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putDouble(value).array();
    out.writeBytes(bytes);
  }

  private static void fieldBytes(ByteArrayOutputStream out, int number, byte[] bytes) {
    out.write(number << 3 | 2); varint(out, bytes.length); out.writeBytes(bytes);
  }

  public static void main(String[] args) throws Exception {
    ByteArrayOutputStream voltage = new ByteArrayOutputStream();
    fieldDouble(voltage, 1, 24.5);
    fieldDouble(voltage, 1, 24.7);
    Map<String, Object> voltageResult = VoltageParser.parse(voltage.toByteArray());
    check(((List<?>) voltageResult.get("values")).size() == 2, "voltage values");

    ByteArrayOutputStream motor = new ByteArrayOutputStream();
    varint(motor, 1 << 3); varint(motor, 0);
    varint(motor, 2 << 3); varint(motor, 1);
    varint(motor, 3 << 3); varint(motor, 0);
    fieldDouble(motor, 4, 42.0); fieldDouble(motor, 5, 24.5);
    fieldDouble(motor, 6, 0.25); fieldDouble(motor, 7, 0.5); fieldDouble(motor, 8, 1.2);
    ByteArrayOutputStream status = new ByteArrayOutputStream();
    fieldBytes(status, 1, motor.toByteArray());
    Map<String, Object> motorResult = MotorStatusParser.parse(status.toByteArray());
    check(((List<?>) motorResult.get("motors")).size() == 1, "motor record");
    Map<?, ?> first = (Map<?, ?>) ((List<?>) motorResult.get("motors")).get(0);
    check(Boolean.TRUE.equals(first.get("online")), "motor online");
    check(Math.abs((Double) first.get("temperatureC") - 42.0) < 0.001, "temperature");

    // R8-P0-02: Unsigned uint32 values >= 0x80000000 must decode losslessly as positive Longs, never negative ints.
    ByteArrayOutputStream highBitMotor = new ByteArrayOutputStream();
    varint(highBitMotor, 1 << 3); varint(highBitMotor, 2);
    varint(highBitMotor, 2 << 3); varint(highBitMotor, 1);
    varint(highBitMotor, 3 << 3); varint(highBitMotor, 0x80000001L);
    varint(highBitMotor, 9 << 3); varint(highBitMotor, 0x80000000L);
    ByteArrayOutputStream highBitStatus = new ByteArrayOutputStream();
    fieldBytes(highBitStatus, 1, highBitMotor.toByteArray());
    Map<String, Object> highBitResult = MotorStatusParser.parse(highBitStatus.toByteArray());
    Map<?, ?> second = (Map<?, ?>) ((List<?>) highBitResult.get("motors")).get(0);
    check(Long.valueOf(0x80000001L).equals(second.get("statusCode")), "uint32 statusCode must stay positive Long");
    List<?> errs = (List<?>) second.get("errors");
    check(errs.size() == 1 && Long.valueOf(0x80000000L).equals(errs.get(0)), "uint32 error 0x80000000 must stay positive Long");
    System.out.println("PASS: voltage and motor diagnostics protobuf projections");
  }
}
