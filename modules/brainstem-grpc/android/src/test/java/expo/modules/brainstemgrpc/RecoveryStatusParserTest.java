package expo.modules.brainstemgrpc;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

/** Standalone JVM checks for canonical BrainStem v1 RobotRecovery and profile mode capabilities. */
public final class RecoveryStatusParserTest {
  private static void check(boolean value) { if (!value) throw new AssertionError("fixture mismatch"); }
  private static void varint(ByteArrayOutputStream out, int value) {
    while ((value & ~0x7f) != 0) { out.write((value & 0x7f) | 0x80); value >>>= 7; }
    out.write(value);
  }
  private static void tag(ByteArrayOutputStream out, int field, int wire) { varint(out, (field << 3) | wire); }
  private static void text(ByteArrayOutputStream out, int field, String value) {
    byte[] bytes = value.getBytes(StandardCharsets.UTF_8);
    tag(out, field, 2);
    varint(out, bytes.length);
    out.write(bytes, 0, bytes.length);
  }
  private static void bool(ByteArrayOutputStream out, int field, boolean value) {
    tag(out, field, 0);
    out.write(value ? 1 : 0);
  }
  public static void main(String[] args) throws Exception {
    // 1. Real BrainStem v1 idle-ready status: availability=2, phase=1(Disabled), motor_disable_confirmed=true
    byte[] idleReadyBytes = new byte[] { 0x08, 0x02, 0x10, 0x01, 0x38, 0x01 };
    RecoveryStatusParser.ParsedStatus idleReady = RecoveryStatusParser.parseV1(idleReadyBytes);
    check("absent".equals(idleReady.publicStatus.get("phase")));
    check(Boolean.FALSE.equals(idleReady.publicStatus.get("sessionSelected")));
    check(Boolean.TRUE.equals(idleReady.publicStatus.get("modelConfigured")));
    check(Boolean.TRUE.equals(idleReady.publicStatus.get("enableSequenceVerified")));
    check("none".equals(idleReady.publicStatus.get("reason")));
    check(idleReady.motorDisableConfirmed);

    // 2. Real BrainStem v1 Enter response (Preparing + session_token stripped from publicStatus)
    ByteArrayOutputStream entered = new ByteArrayOutputStream();
    tag(entered, 1, 0); outEnum(entered, 2);
    tag(entered, 2, 0); outEnum(entered, 2); // Preparing
    text(entered, 3, "app-rec-1");
    bool(entered, 5, true);
    text(entered, 6, "rec-secret-token-123");
    bool(entered, 7, false);
    RecoveryStatusParser.ParsedStatus parsedEntered = RecoveryStatusParser.parseV1(entered.toByteArray());
    check("selected".equals(parsedEntered.publicStatus.get("phase")));
    check(Boolean.TRUE.equals(parsedEntered.publicStatus.get("sessionSelected")));
    check("rec-secret-token-123".equals(parsedEntered.sessionToken));
    check("app-rec-1".equals(parsedEntered.operationId));
    check(!parsedEntered.publicStatus.containsKey("sessionToken"));
    check(!parsedEntered.publicStatus.containsKey("session_token"));

    // 3. Real BrainStem v1 Standing (phase=9) -> stable-stand + locomotionAvailable
    ByteArrayOutputStream standing = new ByteArrayOutputStream();
    tag(standing, 1, 0); outEnum(standing, 2);
    tag(standing, 2, 0); outEnum(standing, 9);
    text(standing, 3, "app-rec-1");
    bool(standing, 5, true);
    Map<String, Object> parsedStanding = RecoveryStatusParser.parse(standing.toByteArray());
    check("stable-stand".equals(parsedStanding.get("phase")));
    check(Boolean.TRUE.equals(parsedStanding.get("sessionSelected")));
    check(Boolean.TRUE.equals(parsedStanding.get("stableStand")));
    check(Boolean.TRUE.equals(parsedStanding.get("locomotionAvailable")));
    check("recovery".equals(parsedStanding.get("activeModeId")));

    // 4. Real BrainStem v1 requires_grounded_and_idle & recovery_not_configured
    ByteArrayOutputStream needIdle = new ByteArrayOutputStream();
    tag(needIdle, 1, 0); outEnum(needIdle, 1);
    tag(needIdle, 2, 0); outEnum(needIdle, 1);
    text(needIdle, 4, "requires_grounded_and_idle");
    Map<String, Object> parsedNeedIdle = RecoveryStatusParser.parse(needIdle.toByteArray());
    check(Boolean.TRUE.equals(parsedNeedIdle.get("modelConfigured")));
    check("precondition".equals(parsedNeedIdle.get("reason")));
    check("requires_grounded_and_idle".equals(parsedNeedIdle.get("detail")));

    ByteArrayOutputStream notConf = new ByteArrayOutputStream();
    tag(notConf, 1, 0); outEnum(notConf, 1);
    tag(notConf, 2, 0); outEnum(notConf, 1);
    text(notConf, 4, "recovery_not_configured");
    Map<String, Object> parsedNotConf = RecoveryStatusParser.parse(notConf.toByteArray());
    check(Boolean.FALSE.equals(parsedNotConf.get("modelConfigured")));
    check("model-not-configured".equals(parsedNotConf.get("reason")));

    // 5. RecoveryActionReply (Start/Cancel)
    ByteArrayOutputStream replyBytes = new ByteArrayOutputStream();
    text(replyBytes, 1, "app-rec-1");
    tag(replyBytes, 2, 0); outEnum(replyBytes, 1); // Accepted
    tag(replyBytes, 3, 0); outEnum(replyBytes, 4); // Recovering
    RecoveryStatusParser.ActionReply reply = RecoveryStatusParser.parseActionReply(replyBytes.toByteArray());
    check(reply.decision == RecoveryStatusParser.DECISION_ACCEPTED);
    check(reply.rawPhase == RecoveryStatusParser.PHASE_RECOVERING);
    check("getting-up".equals(reply.toPublicStatus(true).get("phase")));

    // 6. Empty defaults & malformed rejections
    Map<String, Object> defaults = RecoveryStatusParser.parse(new byte[0]);
    check("unspecified".equals(defaults.get("phase")) && Boolean.FALSE.equals(defaults.get("modelConfigured")));
    try { RecoveryStatusParser.parse(new byte[] { 8, 9 }); throw new AssertionError("accepted unknown availability"); }
    catch (IOException expected) { }
    try { RecoveryStatusParser.parse(new byte[] { 0x10, 0x0d }); throw new AssertionError("accepted unknown phase"); }
    catch (IOException expected) { }
    // Legacy v2 wire layout (field 7 string) rejected cleanly as UnsupportedSchemaException
    ByteArrayOutputStream oldV2 = new ByteArrayOutputStream();
    tag(oldV2, 1, 0); outEnum(oldV2, 2);
    text(oldV2, 7, "recovery");
    try { RecoveryStatusParser.parse(oldV2.toByteArray()); throw new AssertionError("accepted mismatched v2 schema"); }
    catch (RecoveryStatusParser.UnsupportedSchemaException expected) { }

    // 7. ProfileInfo modeCapabilities checks
    ByteArrayOutputStream capability = new ByteArrayOutputStream();
    text(capability, 1, "recovery");
    tag(capability, 2, 0); outEnum(capability, 2);
    tag(capability, 3, 0); outEnum(capability, 2);
    ByteArrayOutputStream locomotion = new ByteArrayOutputStream();
    text(locomotion, 1, "flat");
    tag(locomotion, 2, 0); outEnum(locomotion, 1);
    tag(locomotion, 3, 0); outEnum(locomotion, 1);
    text(locomotion, 4, "w5_flat");
    text(locomotion, 5, "not now");
    ByteArrayOutputStream profile = new ByteArrayOutputStream();
    text(profile, 1, "flat");
    text(profile, 4, "平地");
    tag(profile, 5, 2);
    varint(profile, capability.size());
    profile.write(capability.toByteArray(), 0, capability.size());
    tag(profile, 5, 2);
    varint(profile, locomotion.size());
    profile.write(locomotion.toByteArray(), 0, locomotion.size());
    text(profile, 6, "recovery");
    Map<String, Object> parsedProfile = ProfileInfoParser.parse(profile.toByteArray());
    @SuppressWarnings("unchecked") List<Map<String, Object>> modes = (List<Map<String, Object>>) parsedProfile.get("modeCapabilities");
    check(modes.size() == 2 && "recovery".equals(modes.get(0).get("id")));
    check("recovery-action".equals(modes.get(0).get("kind")) && "available".equals(modes.get(0).get("availability")));
    check("".equals(modes.get(0).get("profileId")) && Boolean.TRUE.equals(modes.get(0).get("available")));
    check(!modes.get(0).containsKey("label"));
    check("locomotion".equals(modes.get(1).get("kind")) && "unavailable".equals(modes.get(1).get("availability")));
    check("w5_flat".equals(modes.get(1).get("profileId")) && Boolean.FALSE.equals(modes.get(1).get("available")));
    check("not now".equals(modes.get(1).get("unavailableReason")));
    check("recovery".equals(parsedProfile.get("activeModeId")));
    Map<String, Object> oldProfile = ProfileInfoParser.parse(new byte[0]);
    check(!oldProfile.containsKey("modeCapabilities") && !oldProfile.containsKey("activeModeId"));
    ByteArrayOutputStream legacy = new ByteArrayOutputStream();
    text(legacy, 1, "recovery");
    tag(legacy, 2, 0); outEnum(legacy, 2);
    text(legacy, 3, "摔倒恢复");
    bool(legacy, 4, true);
    ByteArrayOutputStream legacyProfile = new ByteArrayOutputStream();
    tag(legacyProfile, 5, 2);
    varint(legacyProfile, legacy.size());
    legacyProfile.write(legacy.toByteArray(), 0, legacy.size());
    try { ProfileInfoParser.parse(legacyProfile.toByteArray()); throw new AssertionError("accepted label/bool capability"); }
    catch (IOException expected) { }
    System.out.println("PASS: recovery status and profile mode capabilities");
  }
  private static void outEnum(ByteArrayOutputStream out, int value) { out.write(value); }
}
