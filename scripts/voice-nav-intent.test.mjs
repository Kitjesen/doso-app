import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  evaluateVoiceSafetyGate,
  matchVoiceNavTarget,
  normalizeTargetName,
  parseVoiceConfirmationReply,
  parseVoiceNavIntent,
} from '../src/features/voice/voiceNavIntentParser.ts';

const SAVED_TARGETS = Object.freeze([
  {
    id: 'room-1f-meeting',
    name: '1F 会议室',
    floor: '1F',
    kind: 'room',
    aliases: ['一楼会议室', '小会议室'],
  },
  {
    id: 'room-2f-meeting',
    name: '2F 会议室',
    floor: '2F',
    kind: 'room',
    aliases: ['二楼会议室', '大会议室'],
  },
  {
    id: 'poi-charger-1',
    name: '自动充电桩',
    floor: '1F',
    kind: 'charger',
    aliases: ['充电桩', '1号充电桩', '回充桩'],
  },
  {
    id: 'poi-front-desk',
    name: '大堂前台',
    floor: '1F',
    kind: 'poi',
    aliases: ['前台', '接待台'],
  },
  {
    id: 'room-pantry',
    name: '茶水间',
    floor: '1F',
    kind: 'room',
    aliases: ['咖啡角'],
  },
  {
    id: 'poi-parking',
    name: 'B1 停车场',
    floor: 'B1',
    kind: 'poi',
    aliases: ['地下停车场', '车库'],
  },
  {
    id: 'room-lab',
    name: '研发实验室',
    floor: '2F',
    kind: 'room',
    aliases: ['实验室', '测试间'],
  },
  {
    id: 'poi-warehouse',
    name: 'A区仓库',
    floor: '1F',
    kind: 'waypoint',
    aliases: ['一号仓库', '仓库'],
  },
]);

function assertCleanUiLabel(label) {
  assert.equal(typeof label, 'string');
  assert.ok(label.length >= 2 && label.length <= 6, `uiLabel "${label}" must stay 2-6 chars`);
  assert.doesNotMatch(label, /[()（）]/, `uiLabel "${label}" must not contain parenthetical explanation`);
  assert.doesNotMatch(
    label,
    /grpc|rpc|asr|json|api|lingtu|zenoh|motion_confirm|safe_query/i,
    `uiLabel "${label}" must not expose internal implementation terms`,
  );
}

describe('voiceNavIntentParser — emergency stop highest priority', () => {
  test('recognizes diverse Chinese and English emergency stop variants with zero confirmation', () => {
    const emergencyVariants = [
      '急停',
      '停下',
      '立刻停',
      '马上停下来！',
      '赶紧停住',
      '快点停下',
      '快停！',
      '别动',
      '别动了',
      '站住',
      '刹车',
      '刹住',
      '停停停',
      '停',
      '豆酥，急停！',
      '小狗快停下',
      'STOP',
      'e-stop',
    ];

    for (const phrase of emergencyVariants) {
      const res = parseVoiceNavIntent(phrase, { knownTargets: SAVED_TARGETS });
      assert.equal(res.matched, true, `expected match for "${phrase}"`);
      assert.equal(res.intent.kind, 'emergency_stop', `expected emergency_stop for "${phrase}"`);
      assert.equal(res.risk, 'immediate_stop');
      assert.equal(res.gate.decision, 'execute_now');
      assert.equal(res.gate.requiresConfirmation, false);
      assert.equal(res.gate.reasonCode, 'emergency_bypass');
      assertCleanUiLabel(res.gate.uiLabel);
    }
  });

  test('emergency stop overrides conflicting commands, disabled voice toggle, and missing wake word', () => {
    const overrideRes = parseVoiceNavIntent('带我去会议室，不对，快停下', {
      knownTargets: SAVED_TARGETS,
      voiceControlEnabled: false,
      requireWakeWord: true,
    });
    assert.equal(overrideRes.intent.kind, 'emergency_stop');
    assert.equal(overrideRes.risk, 'immediate_stop');
    assert.equal(overrideRes.gate.decision, 'execute_now');
    assert.equal(overrideRes.gate.requiresConfirmation, false);

    // "快点停下" must never be misclassified as speed-up ("快点")
    const fastStop = parseVoiceNavIntent('快点停下', { voiceMotionAutoExecute: true });
    assert.equal(fastStop.intent.kind, 'emergency_stop');
    assert.equal(fastStop.risk, 'immediate_stop');

    // Emergency stop still executes at moderate ASR confidence (0.38 >= 0.30)
    const noisyStop = parseVoiceNavIntent('立刻停', {
      voiceControlEnabled: false,
      requireWakeWord: true,
      asrConfidence: 0.38,
    });
    assert.equal(noisyStop.intent.kind, 'emergency_stop');
    assert.equal(noisyStop.gate.decision, 'execute_now');

    // Only ultra-low garbage confidence (< 0.30) is rejected
    const garbageStop = parseVoiceNavIntent('急停', { asrConfidence: 0.15 });
    assert.equal(garbageStop.gate.decision, 'reject');
    assert.equal(garbageStop.gate.reasonCode, 'low_confidence');
  });

  test('protects stop-containing location nouns and task pause/cancel from false e-stop', () => {
    const parking = parseVoiceNavIntent('去B1停车场', { knownTargets: SAVED_TARGETS });
    assert.equal(parking.intent.kind, 'navigate_to_target');
    assert.equal(parking.intent.matchedTarget?.id, 'poi-parking');

    const pauseNav = parseVoiceNavIntent('暂停导航', { knownTargets: SAVED_TARGETS });
    assert.equal(pauseNav.intent.kind, 'pause_navigation');
    assert.equal(pauseNav.risk, 'safe_query');

    const cancelNav = parseVoiceNavIntent('停止导航', { knownTargets: SAVED_TARGETS });
    assert.equal(cancelNav.intent.kind, 'cancel_navigation');
    assert.equal(cancelNav.risk, 'safe_query');

    for (const nonEmergency of ['别急停', '不要停', '刚才急停了', '为什么停了', '怎么突然停下了']) {
      const res = parseVoiceNavIntent(nonEmergency, { knownTargets: SAVED_TARGETS });
      assert.notEqual(res.intent.kind, 'emergency_stop', `"${nonEmergency}" must not trigger e-stop`);
      assert.equal(res.gate.decision, 'reject');
    }
  });
});

describe('voiceNavIntentParser — semantic & waypoint navigation + fuzzy matching', () => {
  test('extracts target names across colloquial go_to and guide_me phrasing', () => {
    const cases = [
      { text: '去充电桩', style: 'go_to', targetId: 'poi-charger-1' },
      { text: '回去充电', style: 'go_to', targetId: 'poi-charger-1' },
      { text: '回前台', style: 'go_to', targetId: 'poi-front-desk' },
      { text: '回一下大堂前台吧', style: 'go_to', targetId: 'poi-front-desk' },
      { text: '带我去二楼会议室', style: 'guide_me', targetId: 'room-2f-meeting' },
      { text: '领我去2F会议室', style: 'guide_me', targetId: 'room-2f-meeting' },
      { text: '麻烦带我去一下一楼的会议室', style: 'guide_me', targetId: 'room-1f-meeting' },
      { text: '到茶水间去', style: 'go_to', targetId: 'room-pantry' },
      { text: '带我找一下咖啡角', style: 'guide_me', targetId: 'room-pantry' },
      { text: '前往研发实验室', style: 'go_to', targetId: 'room-lab' },
      { text: '导航到A区仓库', style: 'go_to', targetId: 'poi-warehouse' },
      { text: '带路去地下停车场', style: 'guide_me', targetId: 'poi-parking' },
    ];

    for (const c of cases) {
      const res = parseVoiceNavIntent(c.text, { knownTargets: SAVED_TARGETS });
      assert.equal(res.matched, true, `expected match for "${c.text}"`);
      assert.equal(res.intent.kind, 'navigate_to_target', `expected navigate for "${c.text}"`);
      assert.equal(res.intent.navigationStyle, c.style, `style mismatch for "${c.text}"`);
      assert.equal(res.intent.matchStatus, 'matched', `matchStatus mismatch for "${c.text}"`);
      assert.equal(res.intent.matchedTarget?.id, c.targetId, `target mismatch for "${c.text}"`);
      assert.equal(res.risk, 'motion_confirm');
      assert.equal(res.gate.decision, 'require_confirm');
      assert.equal(res.gate.requiresConfirmation, true);
      assertCleanUiLabel(res.gate.uiLabel);
    }
  });

  test('detects multi-floor room ambiguity and requests target clarification', () => {
    const res = parseVoiceNavIntent('带我去会议室', {
      knownTargets: SAVED_TARGETS,
      voiceMotionAutoExecute: true, // Even if auto-execute is armed, ambiguity must clarify first!
    });
    assert.equal(res.intent.kind, 'navigate_to_target');
    assert.equal(res.intent.navigationStyle, 'guide_me');
    assert.equal(res.intent.matchStatus, 'ambiguous');
    assert.equal(res.intent.matchedTarget, null);
    assert.equal(res.intent.candidates.length, 2);
    assert.deepEqual(
      res.intent.candidates.map((item) => item.target.id).sort(),
      ['room-1f-meeting', 'room-2f-meeting'],
    );
    assert.equal(res.gate.decision, 'clarify_target');
    assert.equal(res.gate.requiresConfirmation, true);
    assert.equal(res.gate.reasonCode, 'target_ambiguous');
    assertCleanUiLabel(res.gate.uiLabel);
  });

  test('handles Chinese ASR homophone errors and floor normalization via fuzzy matching', () => {
    assert.equal(normalizeTargetName('地下一层 停车场'), 'b1停车场');
    assert.equal(normalizeTargetName('二楼的会议室'), '2f会议室');
    assert.equal(normalizeTargetName('一号 充电桩'), '1号充电桩');

    const fuzzyCases = [
      { text: '去充点装', targetId: 'poi-charger-1' },
      { text: '带我去查水间', targetId: 'room-pantry' },
      { text: '去一楼会议是', targetId: 'room-1f-meeting' },
      { text: '回大堂前太', targetId: 'poi-front-desk' },
      { text: '去负一楼停车场', targetId: 'poi-parking' },
    ];

    for (const c of fuzzyCases) {
      const res = parseVoiceNavIntent(c.text, { knownTargets: SAVED_TARGETS });
      assert.equal(res.intent.kind, 'navigate_to_target', `expected navigate for "${c.text}"`);
      assert.equal(res.intent.matchStatus, 'matched', `expected fuzzy match for "${c.text}"`);
      assert.equal(res.intent.matchedTarget?.id, c.targetId, `wrong target for "${c.text}"`);
    }

    // Floor mismatch must never cross-match 3F 会议室 to 1F/2F 会议室
    const wrongFloor = matchVoiceNavTarget('三楼会议室', SAVED_TARGETS);
    assert.equal(wrongFloor.status, 'unmatched');
    assert.equal(wrongFloor.matchedTarget, null);
  });

  test('rejects unknown destinations when knownTargets is supplied and keeps unresolved mode when omitted', () => {
    const unknownTarget = parseVoiceNavIntent('带我去火星基地', { knownTargets: SAVED_TARGETS });
    assert.equal(unknownTarget.intent.kind, 'navigate_to_target');
    assert.equal(unknownTarget.intent.matchStatus, 'unmatched');
    assert.equal(unknownTarget.gate.decision, 'reject');
    assert.equal(unknownTarget.gate.reasonCode, 'target_not_found');
    assertCleanUiLabel(unknownTarget.gate.uiLabel);

    const unresolved = parseVoiceNavIntent('带我去会议室');
    assert.equal(unresolved.intent.kind, 'navigate_to_target');
    assert.equal(unresolved.intent.matchStatus, 'unresolved');
    assert.equal(unresolved.intent.targetQuery, '会议室');
    assert.equal(unresolved.gate.decision, 'require_confirm');
  });
});

describe('voiceNavIntentParser — task, mode, theme, posture, speed & status controls', () => {
  test('parses all required task and mode commands with accurate risk tiers', () => {
    const cases = [
      { text: '暂停导航', kind: 'pause_navigation', risk: 'safe_query', decision: 'execute_now', extra: { scope: 'navigation' } },
      { text: '先暂停巡检', kind: 'pause_navigation', risk: 'safe_query', decision: 'execute_now', extra: { scope: 'patrol' } },
      { text: '等一下', kind: 'pause_navigation', risk: 'safe_query', decision: 'execute_now', extra: { scope: 'mission' } },
      { text: '继续巡检', kind: 'resume_mission', risk: 'motion_confirm', decision: 'require_confirm', extra: { scope: 'patrol' } },
      { text: '恢复导航', kind: 'resume_mission', risk: 'motion_confirm', decision: 'require_confirm', extra: { scope: 'navigation' } },
      { text: '接着走', kind: 'resume_mission', risk: 'motion_confirm', decision: 'require_confirm', extra: { scope: 'mission' } },
      { text: '取消导航', kind: 'cancel_navigation', risk: 'safe_query', decision: 'execute_now', extra: { scope: 'navigation' } },
      { text: '终止巡检', kind: 'cancel_navigation', risk: 'safe_query', decision: 'execute_now', extra: { scope: 'patrol' } },
      { text: '不去了', kind: 'cancel_navigation', risk: 'safe_query', decision: 'execute_now', extra: { scope: 'mission' } },
      { text: '原路返航', kind: 'return_home', risk: 'motion_confirm', decision: 'require_confirm', extra: { mode: 'retrace' } },
      { text: '返回起点', kind: 'return_home', risk: 'motion_confirm', decision: 'require_confirm', extra: { mode: 'origin' } },
      { text: '开始探索', kind: 'start_exploration', risk: 'motion_confirm', decision: 'require_confirm', extra: {} },
      { text: '自主探索', kind: 'start_exploration', risk: 'motion_confirm', decision: 'require_confirm', extra: {} },
      { text: '切强光', kind: 'switch_display_theme', risk: 'safe_query', decision: 'execute_now', extra: { theme: 'sunlight' } },
      { text: '把屏幕切到强光模式', kind: 'switch_display_theme', risk: 'safe_query', decision: 'execute_now', extra: { theme: 'sunlight' } },
      { text: '切夜间', kind: 'switch_display_theme', risk: 'safe_query', decision: 'execute_now', extra: { theme: 'night' } },
      { text: '打开深色模式', kind: 'switch_display_theme', risk: 'safe_query', decision: 'execute_now', extra: { theme: 'night' } },
      { text: '站起来', kind: 'posture_control', risk: 'motion_confirm', decision: 'require_confirm', extra: { posture: 'stand' } },
      { text: '起立', kind: 'posture_control', risk: 'motion_confirm', decision: 'require_confirm', extra: { posture: 'stand' } },
      { text: '坐下', kind: 'posture_control', risk: 'motion_confirm', decision: 'require_confirm', extra: { posture: 'sit' } },
      { text: '趴下吧', kind: 'posture_control', risk: 'motion_confirm', decision: 'require_confirm', extra: { posture: 'sit' } },
      { text: '慢一点', kind: 'adjust_speed', risk: 'safe_query', decision: 'execute_now', extra: { direction: 'slower' } },
      { text: '把速度放慢一点', kind: 'adjust_speed', risk: 'safe_query', decision: 'execute_now', extra: { direction: 'slower' } },
      { text: '快一点', kind: 'adjust_speed', risk: 'motion_confirm', decision: 'require_confirm', extra: { direction: 'faster' } },
      { text: '提速', kind: 'adjust_speed', risk: 'motion_confirm', decision: 'require_confirm', extra: { direction: 'faster' } },
      { text: '还有多少电', kind: 'query_status', risk: 'safe_query', decision: 'execute_now', extra: { topic: 'battery' } },
      { text: '现在在哪', kind: 'query_status', risk: 'safe_query', decision: 'execute_now', extra: { topic: 'location' } },
      { text: '离目标还有多远', kind: 'query_status', risk: 'safe_query', decision: 'execute_now', extra: { topic: 'mission' } },
      { text: '当前状态', kind: 'query_status', risk: 'safe_query', decision: 'execute_now', extra: { topic: 'general' } },
    ];

    for (const c of cases) {
      const res = parseVoiceNavIntent(c.text, { knownTargets: SAVED_TARGETS });
      assert.equal(res.matched, true, `expected match for "${c.text}"`);
      assert.equal(res.intent.kind, c.kind, `kind mismatch for "${c.text}"`);
      assert.equal(res.risk, c.risk, `risk mismatch for "${c.text}"`);
      assert.equal(res.gate.decision, c.decision, `decision mismatch for "${c.text}"`);
      for (const [k, v] of Object.entries(c.extra)) {
        assert.equal(res.intent[k], v, `field "${k}" mismatch for "${c.text}"`);
      }
      assertCleanUiLabel(res.gate.uiLabel);
    }
  });
});

describe('voiceNavIntentParser — tiered safety gate & wake-word enforcement', () => {
  test('motion_confirm auto-executes only when armed with sufficient ASR confidence', () => {
    const armedHigh = parseVoiceNavIntent('去充电桩', {
      knownTargets: SAVED_TARGETS,
      voiceMotionAutoExecute: true,
      asrConfidence: 0.91,
    });
    assert.equal(armedHigh.gate.decision, 'execute_now');
    assert.equal(armedHigh.gate.requiresConfirmation, false);
    assert.equal(armedHigh.gate.reasonCode, 'voice_motion_armed');
    assertCleanUiLabel(armedHigh.gate.uiLabel);

    // Medium confidence (0.68 >= 0.55 but < 0.80) downgrades to require_confirm for safety
    const armedMedium = parseVoiceNavIntent('去充电桩', {
      knownTargets: SAVED_TARGETS,
      voiceMotionAutoExecute: true,
      asrConfidence: 0.68,
    });
    assert.equal(armedMedium.gate.decision, 'require_confirm');
    assert.equal(armedMedium.gate.requiresConfirmation, true);
    assert.equal(armedMedium.gate.reasonCode, 'confirm_motion_required');

    // Low confidence (< 0.55) rejects completely
    const lowConf = parseVoiceNavIntent('去充电桩', {
      knownTargets: SAVED_TARGETS,
      voiceMotionAutoExecute: true,
      asrConfidence: 0.42,
    });
    assert.equal(lowConf.gate.decision, 'reject');
    assert.equal(lowConf.gate.reasonCode, 'low_confidence');
  });

  test('voiceControlEnabled=false blocks safe_query and motion_confirm while allowing immediate_stop', () => {
    const themeBlocked = parseVoiceNavIntent('切强光', { voiceControlEnabled: false });
    assert.equal(themeBlocked.gate.decision, 'reject');
    assert.equal(themeBlocked.gate.reasonCode, 'voice_disabled');
    assertCleanUiLabel(themeBlocked.gate.uiLabel);

    const motionBlocked = parseVoiceNavIntent('原路返航', {
      voiceControlEnabled: false,
      voiceMotionAutoExecute: true,
    });
    assert.equal(motionBlocked.gate.decision, 'reject');
    assert.equal(motionBlocked.gate.reasonCode, 'voice_disabled');

    const stopAllowed = parseVoiceNavIntent('停下', { voiceControlEnabled: false });
    assert.equal(stopAllowed.gate.decision, 'execute_now');
    assert.equal(stopAllowed.gate.reasonCode, 'emergency_bypass');
  });

  test('requireWakeWord prevents accidental far-field activation except emergency stop', () => {
    const noWake = parseVoiceNavIntent('去前台', {
      knownTargets: SAVED_TARGETS,
      requireWakeWord: true,
      voiceMotionAutoExecute: true,
    });
    assert.equal(noWake.wakeWordDetected, false);
    assert.equal(noWake.gate.decision, 'reject');
    assert.equal(noWake.gate.reasonCode, 'wake_word_missing');
    assertCleanUiLabel(noWake.gate.uiLabel);

    const withWake = parseVoiceNavIntent('你好豆酥，去前台', {
      knownTargets: SAVED_TARGETS,
      requireWakeWord: true,
      voiceMotionAutoExecute: true,
    });
    assert.equal(withWake.wakeWordDetected, true);
    assert.equal(withWake.wakeWord, '你好豆酥');
    assert.equal(withWake.intent.kind, 'navigate_to_target');
    assert.equal(withWake.intent.matchedTarget?.id, 'poi-front-desk');
    assert.equal(withWake.gate.decision, 'execute_now');

    const emergencyNoWake = parseVoiceNavIntent('急停', { requireWakeWord: true });
    assert.equal(emergencyNoWake.wakeWordDetected, false);
    assert.equal(emergencyNoWake.gate.decision, 'execute_now');
  });

  test('evaluateVoiceSafetyGate can re-evaluate an already parsed intent cleanly', () => {
    const parsed = parseVoiceNavIntent('原路返航');
    assert.equal(parsed.gate.decision, 'require_confirm');

    const armedGate = evaluateVoiceSafetyGate(parsed.intent, {
      voiceControlEnabled: true,
      voiceMotionAutoExecute: true,
    });
    assert.equal(armedGate.decision, 'execute_now');
    assert.equal(armedGate.reasonCode, 'voice_motion_armed');
    assertCleanUiLabel(armedGate.uiLabel);
  });
});

describe('voiceNavIntentParser — anti-noise & false-trigger interception', () => {
  test('blocks fillers, chitchat, third-party speech, non-locomotion speed phrases, negations, and long transcripts', () => {
    const noiseAndChitchat = [
      '',
      '   ',
      '。。。',
      '嗯嗯',
      '哈哈哈哈',
      '哎呀',
      '今天天气真不错',
      '我一会儿去会议室开会',
      '我等下去前台拿个快递',
      '他去充电桩了',
      '昨天去过茶水间',
      '大家坐下开会',
      '我坐下歇会儿',
      '你站起来干嘛',
      '手机电量不够了',
      '慢一点说我听不清',
      '快一点吃饭吧',
      '写快一点',
      '去吃饭',
      '回去睡觉',
      '去开会',
      '大家好我们今天下午三点去会议室讨论一下季度汇报顺便让行政在前台安排下茶水和充电桩位置',
    ];

    for (const sample of noiseAndChitchat) {
      const res = parseVoiceNavIntent(sample, {
        knownTargets: SAVED_TARGETS,
        voiceMotionAutoExecute: true,
      });
      assert.equal(res.matched, false, `false trigger on "${sample}" -> ${res.intent.kind}`);
      assert.equal(res.intent.kind, 'unknown');
      assert.equal(res.gate.decision, 'reject');
      assert.equal(res.gate.reasonCode, 'noise_or_chitchat');
      assertCleanUiLabel(res.gate.uiLabel);
    }

    const negatedCommands = [
      '别去会议室',
      '不要去充电桩',
      '不用返航',
      '别坐下',
      '不要站起来',
      '别切夜间',
      '别停',
      '不要急停',
    ];

    for (const sample of negatedCommands) {
      const res = parseVoiceNavIntent(sample, {
        knownTargets: SAVED_TARGETS,
        voiceMotionAutoExecute: true,
      });
      assert.equal(res.matched, false, `negated command must not trigger: "${sample}"`);
      assert.equal(res.gate.decision, 'reject');
      assert.equal(res.gate.reasonCode, 'negated_command');
      assertCleanUiLabel(res.gate.uiLabel);
    }
  });
});

describe('voiceNavIntentParser — follow-up confirmation reply parser', () => {
  test('classifies confirm, cancel, emergency_stop, and unknown follow-up replies', () => {
    for (const yes of ['确认', '确认执行', '好的', '去吧', '走吧', '开始吧', '出发', '没问题']) {
      assert.equal(parseVoiceConfirmationReply(yes), 'confirm', `expected confirm for "${yes}"`);
    }
    for (const no of ['取消', '算了', '不用了', '别去了', '不去了']) {
      assert.equal(parseVoiceConfirmationReply(no), 'cancel', `expected cancel for "${no}"`);
    }
    for (const stop of ['急停', '停下', '快停']) {
      assert.equal(parseVoiceConfirmationReply(stop), 'emergency_stop', `expected emergency_stop for "${stop}"`);
    }
    for (const other of ['', '嗯', '今天天气不错', '去会议室']) {
      assert.equal(parseVoiceConfirmationReply(other), 'unknown', `expected unknown for "${other}"`);
    }
  });
});
