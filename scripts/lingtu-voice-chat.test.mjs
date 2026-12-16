import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);

const hudSource = await readFile(new URL('../src/components/controlLandscapeHud.tsx', import.meta.url), 'utf8');
const panelSource = await readFile(new URL('../src/components/ControlVoiceChatPanel.tsx', import.meta.url), 'utf8');
const hookSource = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
const serviceSource = await readFile(new URL('../src/services/lingtuVoiceChat.ts', import.meta.url), 'utf8');
const bridgeSource = await readFile(new URL('../iot/brainstem-bridge/src/devLanBridge.js', import.meta.url), 'utf8');
const controlSource = await readFile(new URL('../src/screens/ControlScreen.tsx', import.meta.url), 'utf8');
const referenceUiSource = await readFile(new URL('../src/components/ControlReferenceUi.tsx', import.meta.url), 'utf8');

function loadVoiceService() {
  const mod = { exports: {} };
  const compiled = ts.transpileModule(serviceSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compiled, {
    module: mod,
    exports: mod.exports,
    __DEV__: false,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    require(name) {
      if (name === 'react-native') return { Platform: { OS: 'ios' } };
      if (name === './brainstemGrpc') {
        return {
          isNativeVoiceInputAvailable: async () => false,
          recognizeNativeVoiceOnce: async () => '',
          speakNativeVoiceText: async () => false,
          stopNativeVoiceSpeech: () => {},
        };
      }
      if (name === './brainstemWebDevBridge') {
        return { resolveWebDevBridgeOrigin: () => 'http://127.0.0.1:8121' };
      }
      if (name === './lingtuReadOnly') {
        return {
          validateLingtuOrigin(value, allowLocalHttp = false) {
            const parsed = new URL(String(value).trim());
            if (parsed.protocol === 'https:') return parsed.origin;
            if (allowLocalHttp && parsed.protocol === 'http:') return parsed.origin;
            throw new Error('config');
          },
        };
      }
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  return mod.exports;
}

const voiceService = loadVoiceService();

test('HUD and Portrait ControlScreen expose flush-left voice wing, single living Bot orb, popovers, subviews, and core controls', () => {
  assert.ok(hudSource.includes('testID="control-hud-voice-toggle"'));
  assert.ok(hudSource.includes('testID="control-hud-voice-presence-dot"'));
  assert.ok(hudSource.includes('testID="control-hud-voice-wing"'));
  assert.ok(hudSource.includes('testID="control-hud-voice-walk-lock"'));
  assert.ok(!hudSource.includes('testID="control-hud-virtual-disc-toggle"'), '圆盘 must stay in Settings, not bottom-left dock');
  assert.ok(!hudSource.includes('testID="control-hud-height-toggle"'), '升降 must not sit in bottom-left voice orb dock');
  assert.ok(!hudSource.includes('testID="control-hud-posture-height"'), '升降 must live in Row 3 motion modes, not bottom posture dock');
  assert.ok(hudSource.includes('testID="control-hud-terrain-capsule-height"'), '升降 sits alongside 平地/楼梯/高台 in Row 3');
  assert.ok(panelSource.includes('testID="control-hud-voice-panel"'));
  assert.ok(panelSource.includes('testID="control-voice-presence-pill"'));
  assert.ok(panelSource.includes('testID="control-voice-role-popover"'));
  assert.ok(panelSource.includes('testID="control-voice-more-popover"'));
  assert.ok(panelSource.includes('testID="control-voice-config-view"'));
  assert.ok(panelSource.includes('testID="control-voice-tab-memory"'));
  assert.ok(panelSource.includes('testID="control-voice-tab-reminders"'));
  assert.ok(panelSource.includes('testID="control-voice-menu-config"'));
  assert.ok(panelSource.includes('testID="control-voice-move-bar"'));
  assert.ok(panelSource.includes('testID="control-voice-move-brake"'));
  assert.ok(panelSource.includes('testID="control-voice-walk-shield"'));
  assert.ok(panelSource.includes('testID="control-voice-walk-popover"'));
  assert.ok(panelSource.includes('testID="control-voice-retry"'));
  assert.ok(!panelSource.includes("{ key: 'moments'"), 'removed 时光 tab must not remain');
  assert.ok(panelSource.includes('testID="control-voice-quick-rail"'));
  assert.ok(panelSource.includes('testID="control-voice-quick-briefing"'));
  assert.ok(panelSource.includes('testID="control-voice-broadcast-toggle"'));
  assert.ok(panelSource.includes('testID="control-voice-timer-bar"'));
  assert.ok(panelSource.includes('testID="control-voice-reminder-repeat-row"'));
  assert.ok(panelSource.includes('testID="control-voice-mic-btn"'));
  assert.ok(panelSource.includes('testID="control-voice-input"'));
  assert.ok(panelSource.includes('testID="control-voice-send-btn"'));
  assert.ok(panelSource.includes('testID="control-voice-memory-search"'));
  assert.ok(panelSource.includes('testID="control-voice-memory-add-pin"'));
  assert.ok(panelSource.includes('testID="control-voice-reminder-add"'));
  assert.ok(controlSource.includes('useRobotVoiceChat('));
  assert.ok(controlSource.includes('voiceChatEstopRef.current?.()'));
  assert.ok(controlSource.includes('testID="control-portrait-voice-toggle"'));
  assert.ok(controlSource.includes('testID="control-portrait-voice-dot"'));
  assert.ok(referenceUiSource.includes("id: 'control-setting-dog-volume'"));
  assert.ok(referenceUiSource.includes("'control-setting-quiet-mode'"));

  // Removed photo/companion/toy controls stay out of UI.
  for (const removedId of [
    'control-voice-quick-scenes',
    'control-voice-quick-photo',
    'control-voice-quick-combos',
    'control-voice-ambient-row',
    'control-voice-idle-life-toggle',
    'control-voice-speakers-section',
    'control-voice-moments-view',
    'control-voice-companion-strip',
    'control-voice-photos-section',
    'control-voice-diaries-section',
  ]) {
    assert.ok(!panelSource.includes(removedId), `removed UI control ${removedId} must not remain`);
  }

  // Consumer-friendly unified 4-char memory category labels (zero raw keys rendered).
  for (const label of ['人物画像', '业务知识', '过往记录', '交互规范']) {
    assert.ok(panelSource.includes(`'${label}'`), `missing unified memory room label ${label}`);
    assert.ok(Object.values(voiceService.VOICE_MEMORY_ROOM_LABELS).includes(label), `missing VOICE_MEMORY_ROOM_LABELS ${label}`);
  }
  assert.ok(panelSource.includes('testID="control-voice-drawer-capabilities-view"'));
  assert.ok(panelSource.includes('testID="control-voice-drawer-style-view"'));
  assert.ok(panelSource.includes('testID="control-voice-cap-reset"'));
  assert.equal(voiceService.formatVoiceToolLabel('move_robot'), '运动控制');
});

test('Zero-jargon, zero-lecturing, zero-parenthetical, and zero-fake-wall sweep across all touched UI files', () => {
  const uiFiles = [
    ['ControlVoiceChatPanel.tsx', panelSource],
    ['ControlScreen.tsx', controlSource],
    ['controlLandscapeHud.tsx', hudSource],
    ['ControlReferenceUi.tsx', referenceUiSource],
  ];
  const forbiddenCopy = /暂未接入|仅作预览|暂不可用|清空上下文|MemPalace|AskMe|记忆宫殿|8770|8780|当前版本暂不支持|点击麦克风说话|对话服务未就绪|语音输入不可用|（最高 2\.5 m\/s）|（1\.0 m\/s）|（电机与策略）|（当前）/;
  for (const [name, src] of uiFiles) {
    assert.doesNotMatch(src, forbiddenCopy, `forbidden copy found in ${name}`);
  }
  assert.doesNotMatch(panelSource, /5050|LingTu|SSE|SpeechRecognition|TTS|ASR|EOT|RPC|HTTP|ONNX|Opus|Qwen|sherpa/);
  assert.doesNotMatch(serviceSource, /AskMe|当前浏览器不支持语音输入|暂未接入|仅作预览|暂不可用|清空上下文/);
  assert.doesNotMatch(hookSource, /语音输入不可用|清空上下文|暂未接入|仅作预览/);

  // Permanently disabled fake placeholder buttons must stay removed.
  assert.doesNotMatch(controlSource, /control-action-prone|control-action-recovery|control-posture-recovery|control-recovery-action/);
  assert.doesNotMatch(referenceUiSource, /control-setting-stop-confirm/);
  assert.doesNotMatch(hudSource, /待接入/);
});

test('LingTu & Xiaosuan voice service wires every pinned :8770 and :5050 v0.0.1 endpoint and drops removed toy/photo routes', () => {
  for (const route of [
    "'/api/v1/agent/options'",
    '/api/v1/agent/conversations',
    "'/api/status'",
    "'/api/capabilities'",
    "'/api/chat'",
    "'/api/transcript'",
    "'/api/stop'",
    "'/api/estop'",
    "'/api/wake'",
    "'/api/quiet_mode'",
    "'/api/volume'",
    "'/api/persona'",
    "'/api/reminders'",
    "'/api/reminders/add'",
    "'/api/reminders/delete'",
    "'/api/reminders/snooze'",
    "'/api/memory/palace'",
    "'/api/memory/add'",
    "'/api/memory/update'",
    "'/api/memory/delete'",
    "'/api/memory/clear-session'",
    "'/api/v1/instruction'",
    '/approvals/',
    '/cancel',
    "'/api/briefing'",
    "'/api/timers'",
    "'/api/timers/start'",
    "'/api/timers/pause'",
    "'/api/timers/resume'",
    "'/api/timers/cancel'",
    "'/api/broadcast'",
  ]) {
    assert.ok(serviceSource.includes(route), `missing route ${route}`);
  }
  for (const removedRoute of [
    '/api/photos',
    '/api/speakers',
    '/api/ambient',
    '/api/scenes',
    '/api/combos',
    '/api/diary',
    '/api/idle_life',
  ]) {
    assert.ok(!serviceSource.includes(removedRoute), `removed route ${removedRoute} must not remain in serviceSource`);
  }
  assert.ok(bridgeSource.includes("url.pathname === '/api/v1/dev-lan/lingtu'"));
});

test('fetchXiaosuanStatus parses v0.0.1 live fields and degrades gracefully for legacy firmware and offline hosts', async () => {
  const fullTarget = {
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async url => {
      assert.equal(url, 'http://192.168.66.64:8770/api/status');
      return {
        status: 200,
        json: async () => ({
          ok: true,
          live_state: 'speaking',
          emotion: 'wink',
          quiet_mode: true,
          volume: 25,
          role: 'companion',
          role_name: '温暖陪伴',
          voice: 'gentle',
          voice_name: '温柔女声思思',
          pending_reminders: 3,
          active_timer: {
            id: 'tmr_1',
            kind: 'pomodoro',
            label: '专注',
            duration_sec: 1500,
            remaining_sec: 1452,
            state: 'running',
            auto_quiet: true,
          },
          active_move: {
            active: true,
            direction: 'turn_left',
            direction_label: '左转',
            is_turn: true,
            current: 45,
            target: 90,
            unit: 'deg',
            progress: 0.5,
            closed_loop: true,
            source: 'imu',
          },
        }),
      };
    },
  };
  const full = await voiceService.fetchXiaosuanStatus(fullTarget);
  assert.equal(full.ok, true);
  assert.equal(full.liveState, 'speaking');
  assert.equal(full.emotion, 'wink');
  assert.equal(full.quietMode, true);
  assert.equal(full.volume, 25);
  assert.equal(full.role, 'companion');
  assert.equal(full.roleName, '陪伴');
  assert.equal(full.voice, 'gentle');
  assert.equal(full.voiceName, '思思');
  assert.equal(full.pendingReminders, 3);
  assert.deepEqual({ ...full.activeTimer }, {
    id: 'tmr_1',
    kind: 'pomodoro',
    label: '专注',
    durationSec: 1500,
    remainingSec: 1452,
    state: 'running',
    autoQuiet: true,
  });
  assert.deepEqual({ ...full.activeMove }, {
    active: true,
    direction: 'turn_left',
    directionLabel: '左转',
    isTurn: true,
    current: 45,
    target: 90,
    unit: 'deg',
    progress: 0.5,
    closedLoop: true,
    source: 'imu',
  });

  // triggerXiaosuanEstop posts to :8770/api/estop and returns disarmed capabilities.
  const estopRes = await voiceService.triggerXiaosuanEstop({
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async (url, init = {}) => {
      assert.equal(url, 'http://192.168.66.64:8770/api/estop');
      assert.equal(init.method, 'POST');
      return {
        status: 200,
        json: async () => ({
          ok: true,
          capabilities: {
            profile: 'assistant',
            profile_name: '日常助手',
            modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: true, vision_nav: false },
          },
        }),
      };
    },
  });
  assert.equal(estopRes.ok, true);
  assert.equal(estopRes.capabilities.modules.voice_walk, false);

  const navStopOk = await voiceService.triggerLingtuMotionStop({
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async (url, init = {}) => {
      assert.equal(url, 'http://192.168.66.64:5050/api/v1/motion/stop');
      assert.equal(init.method, 'POST');
      return { status: 200, json: async () => ({ accepted: true }) };
    },
  });
  assert.equal(navStopOk, true);

  // Older firmware returning only { ok: true } degrades with safe defaults.
  const legacy = await voiceService.fetchXiaosuanStatus({
    origin: 'http://192.168.66.64:8770',
    allowLocalHttp: true,
    fetchImpl: async () => ({ status: 200, json: async () => ({ ok: true }) }),
  });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.liveState, 'idle');
  assert.equal(legacy.emotion, 'neutral');
  assert.equal(legacy.quietMode, false);
  assert.equal(legacy.volume, null);
  assert.equal(legacy.roleName, '伙伴');
  assert.equal(legacy.voiceName, '小何');
  assert.equal(legacy.pendingReminders, 0);
  assert.equal(legacy.activeTimer, null);

  // Offline network rejection surfaces short clean error.
  await assert.rejects(
    () => voiceService.fetchXiaosuanStatus({
      origin: 'http://192.168.66.64:8770',
      allowLocalHttp: true,
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    }),
    err => err.code === 'unavailable' && err.message === '未就绪',
  );
});

test('Hardware audio, quiet mode, persona, and reminder endpoints send pinned payloads and parse responses', async () => {
  const calls = [];
  const target = {
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', origin: parsed.origin, path: parsed.pathname, body });

      if (parsed.pathname === '/api/stop') return { status: 200, json: async () => ({ ok: true }) };
      if (parsed.pathname === '/api/wake') return { status: 200, json: async () => ({ ok: true, live_state: 'listening', emotion: 'happy' }) };
      if (parsed.pathname === '/api/quiet_mode' && (init.method ?? 'GET') === 'GET') {
        return { status: 200, json: async () => ({ ok: true, enabled: false, volume: 65 }) };
      }
      if (parsed.pathname === '/api/quiet_mode' && init.method === 'POST') {
        return { status: 200, json: async () => ({ ok: true, enabled: body.enabled, volume: body.enabled ? 25 : 65 }) };
      }
      if (parsed.pathname === '/api/volume') {
        return { status: 200, json: async () => ({ ok: true, volume: body.volume ?? 50, quiet_mode: false }) };
      }
      if (parsed.pathname === '/api/persona' && (init.method ?? 'GET') === 'GET') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            role: { key: 'xiaosuan', name: '小算伙伴' },
            roles: [
              { key: 'xiaosuan', name: '小算伙伴', active: true },
              { key: 'companion', name: '温暖陪伴', active: false },
            ],
            voice: { key: 'xiaosuan', name: '小何' },
            voices: [
              { key: 'xiaosuan', name: '小何', active: true },
              { key: 'gentle', name: '温柔女声思思', active: false },
            ],
          }),
        };
      }
      if (parsed.pathname === '/api/persona' && init.method === 'POST') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            role: { key: body.role || 'xiaosuan', name: body.role === 'companion' ? '温暖陪伴' : '小算伙伴' },
            voice: { key: body.voice || 'xiaosuan', name: body.voice === 'gentle' ? '思思' : '小何' },
          }),
        };
      }
      if (parsed.pathname === '/api/reminders') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            reminders: [
              { id: 'rem_1', content: '喝水', time_expr: '10分钟后', trigger_at: 1700000600, trigger_at_local: '2026-11-24 18:30:00', status: 'pending' },
            ],
          }),
        };
      }
      if (parsed.pathname === '/api/reminders/add') {
        return { status: 200, json: async () => ({ ok: true, reminder: { id: 'rem_2', content: body.content, time_expr: body.time_expr, status: 'pending' } }) };
      }
      if (parsed.pathname === '/api/reminders/snooze') {
        return { status: 200, json: async () => ({ ok: true, message: '已延后' }) };
      }
      if (parsed.pathname === '/api/reminders/delete') {
        return { status: 200, json: async () => ({ ok: true, message: '已删除' }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  };

  assert.equal((await voiceService.stopXiaosuanVoice(target)).message, '已停止');
  const wakeRes = await voiceService.wakeXiaosuanVoice(target);
  assert.equal(wakeRes.status.liveState, 'listening');
  assert.equal((await voiceService.fetchXiaosuanQuietMode(target)).enabled, false);
  const quietOn = await voiceService.setXiaosuanQuietMode(target, true);
  assert.equal(quietOn.enabled, true);
  assert.equal(quietOn.volume, 25);
  assert.equal(quietOn.message, '轻声已开');

  const volRes = await voiceService.setXiaosuanVolume(target, { volume: 120 });
  assert.equal(volRes.volume, 100);
  assert.equal(calls.find(c => c.path === '/api/volume').body.volume, 100);

  const persona = await voiceService.fetchXiaosuanPersona(target);
  assert.equal(persona.roleId, 'xiaosuan');
  assert.equal(persona.roles[1].shortName, '陪伴');
  assert.equal(persona.voices[1].shortName, '思思');

  const switchedRole = await voiceService.updateXiaosuanPersona(target, { role: 'companion' });
  assert.equal(switchedRole.roleName, '陪伴');
  assert.equal(switchedRole.message, '已切陪伴');
  const switchedVoice = await voiceService.updateXiaosuanPersona(target, { voice: 'gentle' });
  assert.equal(switchedVoice.voiceName, '思思');
  assert.equal(switchedVoice.message, '已切思思');

  const list = await voiceService.fetchVoiceReminders(target);
  assert.equal(list.length, 1);
  assert.equal(list[0].content, '喝水');
  const added = await voiceService.addVoiceReminder(target, { content: '开会', timeExpr: '今晚8点' });
  assert.equal(added.ok, true);
  assert.equal(added.message, '已设提醒');
  const snoozed = await voiceService.snoozeVoiceReminder(target, { id: 'rem_1', minutes: 10 });
  assert.equal(snoozed.message, '已延后10分钟');
  const deleted = await voiceService.deleteVoiceReminder(target, 'rem_1');
  assert.equal(deleted.message, '已删除');

  assert.ok(calls.every(c => c.origin === 'http://192.168.66.64:8770'), 'all Xiaosuan calls must resolve to :8770');
});

test('readXiaosuanVoiceTranscript merges chunked replies by turn_id, preserves source/tool badges, and extracts status', async () => {
  const snap = await voiceService.readXiaosuanVoiceTranscript({
    origin: 'http://192.168.66.64:8770',
    allowLocalHttp: true,
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({
        ok: true,
        live_state: 'speaking',
        emotion: 'happy',
        quiet_mode: false,
        volume: 65,
        pending_reminders: 1,
        events: [
          { seq: 1, turn_id: 't1', event: 'stt', role: 'user', text: '看看前面', source: 'voice', ts: 100 },
          { seq: 2, turn_id: 't1', event: 'tts', role: 'assistant', text: '前面有一张桌子，', source: 'voice', emotion: 'happy', tools: ['look_around'], ts: 101 },
          { seq: 3, turn_id: 't1', event: 'tts', role: 'assistant', text: '上面放着水杯。', source: 'voice', emotion: 'happy', ts: 102 },
          { seq: 4, turn_id: 'rem_turn', event: 'tts', role: 'assistant', text: '记得喝水啦！', source: 'reminder', emotion: 'surprised', ts: 103 },
        ],
      }),
    }),
  });

  assert.equal(snap.status.liveState, 'speaking');
  assert.equal(snap.status.emotion, 'happy');
  assert.equal(snap.status.pendingReminders, 1);
  assert.equal(snap.messages.length, 3, 'two TTS chunks sharing turn_id t1 must aggregate into one bubble');
  assert.equal(snap.messages[0].source, 'voice');
  assert.equal(snap.messages[1].text, '前面有一张桌子，上面放着水杯。');
  assert.deepEqual([...snap.messages[1].tools], ['观察周围']);
  assert.equal(snap.messages[2].source, 'reminder');
});

test('Core :8770 client methods cover briefing, timers, repeat reminders, broadcast, and transcript speaker badges', async () => {
  const calls = [];
  const target = {
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', origin: parsed.origin, path: parsed.pathname, body });

      if (parsed.pathname === '/api/briefing') return { status: 200, json: async () => ({ ok: true, script: '早上好，今天晴朗。' }) };
      if (parsed.pathname === '/api/timers') {
        return { status: 200, json: async () => ({ ok: true, active_timer: { id: 't1', kind: 'pomodoro', label: '专注', duration_sec: 1500, remaining_sec: 1452, state: 'running', auto_quiet: true } }) };
      }
      if (parsed.pathname === '/api/timers/start') {
        return { status: 200, json: async () => ({ ok: true, active_timer: { id: 't2', kind: body.kind, label: body.label || '专注', duration_sec: body.duration_sec, remaining_sec: body.duration_sec, state: 'running', auto_quiet: Boolean(body.auto_quiet) } }) };
      }
      if (parsed.pathname === '/api/timers/pause') {
        return { status: 200, json: async () => ({ ok: true, active_timer: { id: 't2', kind: 'pomodoro', label: '专注', duration_sec: 1500, remaining_sec: 1400, state: 'paused', auto_quiet: true } }) };
      }
      if (parsed.pathname === '/api/timers/resume') {
        return { status: 200, json: async () => ({ ok: true, active_timer: { id: 't2', kind: 'pomodoro', label: '专注', duration_sec: 1500, remaining_sec: 1400, state: 'running', auto_quiet: true } }) };
      }
      if (parsed.pathname === '/api/timers/cancel') return { status: 200, json: async () => ({ ok: true }) };
      if (parsed.pathname === '/api/reminders/add') {
        return { status: 200, json: async () => ({ ok: true, reminder: { id: 'rem_rep', content: body.content, time_expr: body.time_expr, repeat: body.repeat || '', status: 'pending' } }) };
      }
      if (parsed.pathname === '/api/broadcast') return { status: 200, json: async () => ({ ok: true }) };
      if (parsed.pathname === '/api/transcript') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            events: [
              { seq: 1, turn_id: 'spk1', event: 'stt', role: 'user', text: '我是谁', source: 'voice', speaker_id: '方总', ts: 10 },
              { seq: 2, turn_id: 'bcast1', event: 'tts', role: 'user', text: '外卖到了', source: 'broadcast', ts: 11 },
            ],
          }),
        };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  };

  const brief = await voiceService.runBriefing(target, { city: '上海', speak: true });
  assert.equal(brief.message, '已播早报');
  assert.match(brief.text, /晴朗/);

  assert.equal((await voiceService.getTimers(target)).remainingSec, 1452);
  assert.equal(voiceService.formatTimerCountdown(1452), '24:12');
  const started = await voiceService.startTimer(target, { kind: 'pomodoro', durationSec: 1500, label: '专注', autoQuiet: true });
  assert.equal(started.message, '开始专注');
  assert.equal((await voiceService.pauseTimer(target)).timer.state, 'paused');
  assert.equal((await voiceService.resumeTimer(target)).timer.state, 'running');
  assert.equal((await voiceService.cancelTimer(target)).message, '已结束');

  const repRem = await voiceService.addVoiceReminder(target, { content: '吃药', timeExpr: '早8点', repeat: 'weekdays' });
  assert.equal(repRem.reminder.repeat, 'weekdays');
  assert.equal(calls.find(c => c.path === '/api/reminders/add').body.repeat, 'weekdays');

  assert.equal((await voiceService.sendBroadcast(target, '外卖到了')).message, '已传话');

  const tx = await voiceService.readXiaosuanVoiceTranscript(target);
  assert.equal(tx.messages[0].speakerId, '方总');
  assert.equal(tx.messages[1].source, 'broadcast');
  assert.equal(voiceService.formatTranscriptSourceBadge('broadcast'), '传话');
  assert.ok(calls.every(c => c.origin === 'http://192.168.66.64:8770'));
});

function mountVoicePanelHarness({ fetchImpl }) {
  const slots = [];
  const effects = [];
  const pendingEffects = [];
  const timers = new Map();
  const intervals = new Set();
  let timerId = 0;
  let now = 0;
  let cursor = 0;
  let dirty = false;
  let unmounted = false;
  let nodes = [];
  let latestController = null;

  const changed = (prev, next) => !prev || !next || prev.length !== next.length || next.some((v, i) => !Object.is(v, prev[i]));
  const react = {
    useState(initial) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = typeof initial === 'function' ? initial() : initial;
      return [slots[idx], value => {
        if (unmounted) return;
        const next = typeof value === 'function' ? value(slots[idx]) : value;
        if (!Object.is(next, slots[idx])) {
          slots[idx] = next;
          dirty = true;
        }
      }];
    },
    useRef(initial) {
      const idx = cursor++;
      return slots[idx] ??= { current: initial };
    },
    useMemo(factory, deps) {
      const idx = cursor++;
      if (changed(slots[idx]?.deps, deps)) slots[idx] = { deps, value: factory() };
      return slots[idx].value;
    },
    useCallback(cb, deps) {
      const idx = cursor++;
      if (changed(slots[idx]?.deps, deps)) slots[idx] = { deps, value: cb };
      return slots[idx].value;
    },
    useEffect(effect, deps) {
      const idx = cursor++;
      if (changed(slots[idx]?.deps, deps)) {
        pendingEffects.push(() => {
          slots[idx]?.cleanup?.();
          const cleanup = effect();
          slots[idx] = { cleanup, deps };
          effects[idx] = slots[idx];
        });
      }
    },
  };

  const schedSetTimeout = (cb, delay) => { const id = ++timerId; timers.set(id, { cb, due: now + delay }); return id; };
  const schedClearTimeout = id => timers.delete(id);
  const schedSetInterval = (cb, delay) => {
    const id = ++timerId;
    intervals.add(id);
    const step = () => {
      if (!intervals.has(id) || unmounted) return;
      cb();
      if (intervals.has(id) && !unmounted) timers.set(id, { cb: step, due: now + delay });
    };
    timers.set(id, { cb: step, due: now + delay });
    return id;
  };
  const schedClearInterval = id => { intervals.delete(id); timers.delete(id); };

  const rnHost = {
    Image: 'Image',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    TextInput: 'TextInput',
    View: 'View',
    Platform: { OS: 'ios' },
    StyleSheet: { create: v => v },
  };

  const svcMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(serviceSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: svcMod,
    exports: svcMod.exports,
    __DEV__: false,
    URL,
    AbortController,
    fetch: fetchImpl,
    setTimeout: schedSetTimeout,
    clearTimeout: schedClearTimeout,
    require(name) {
      if (name === 'react-native') return rnHost;
      if (name === './brainstemGrpc') {
        return {
          isNativeVoiceInputAvailable: async () => false,
          recognizeNativeVoiceOnce: async () => '',
          speakNativeVoiceText: async () => false,
          stopNativeVoiceSpeech: () => {},
        };
      }
      if (name === './brainstemWebDevBridge') return { resolveWebDevBridgeOrigin: () => 'http://127.0.0.1:8121' };
      if (name === './lingtuReadOnly') {
        return {
          validateLingtuOrigin(value, allowLocalHttp = false) {
            const parsed = new URL(String(value).trim());
            if (parsed.protocol === 'https:') return parsed.origin;
            if (allowLocalHttp && parsed.protocol === 'http:') return parsed.origin;
            throw new Error('config');
          },
        };
      }
      throw new Error(`Unexpected service dependency: ${name}`);
    },
  });

  const hookMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: hookMod,
    exports: hookMod.exports,
    AbortController,
    setTimeout: schedSetTimeout,
    clearTimeout: schedClearTimeout,
    setInterval: schedSetInterval,
    clearInterval: schedClearInterval,
    require(name) {
      if (name === 'react') return react;
      if (name === '../../services/lingtuVoiceChat') return svcMod.exports;
      throw new Error(`Unexpected hook dependency: ${name}`);
    },
  });

  const panelMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(panelSource, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: panelMod,
    exports: panelMod.exports,
    require(name) {
      if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
      if (name === 'react-native') return rnHost;
      if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
      if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
      throw new Error(`Unexpected panel dependency: ${name}`);
    },
  });

  function render() {
    let passes = 0;
    do {
      assert.ok(++passes < 30, 'voice panel effects must settle');
      cursor = 0;
      dirty = false;
      nodes = [];
      latestController = hookMod.exports.useRobotVoiceChat({
        appActive: true,
        connected: true,
        endpoint: 'http://192.168.66.64:8770',
        allowLocalHttp: true,
        volumePercent: 65,
        voiceReplyEnabled: false,
        onToggleVoiceReply: () => {},
      });
      const root = latestController.open
        ? panelMod.exports.ControlVoiceChatPanel({
            controller: latestController,
            onClose: () => latestController.setOpen(false),
            maxHeight: 240,
            surfaceTone: 'dark',
          })
        : null;
      const walk = node => {
        if (node == null || typeof node === 'boolean') return;
        if (Array.isArray(node)) return node.forEach(walk);
        if (typeof node !== 'object') {
          nodes.push({ type: 'copy', value: String(node) });
          return;
        }
        nodes.push(node);
        walk(node.props?.children);
      };
      walk(root);
      while (pendingEffects.length) pendingEffects.shift()();
    } while (dirty);
  }

  render();
  return {
    get controller() { return latestController; },
    get copy() { return nodes.filter(n => n.type === 'copy').map(n => n.value).join(' ').replace(/\s+/g, ' ').trim(); },
    find: id => nodes.find(n => n.props?.testID === id),
    render,
    async settle() { await new Promise(r => setImmediate(r)); render(); },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let nextEntry = null;
        for (const entry of timers) {
          if (entry[1].due <= target && (!nextEntry || entry[1].due < nextEntry[1].due)) nextEntry = entry;
        }
        if (!nextEntry) break;
        const [id, t] = nextEntry;
        now = Math.max(now, t.due);
        timers.delete(id);
        t.cb();
      }
      now = target;
      if (!unmounted) render();
    },
    get activeIntervals() { return intervals.size; },
    unmount() {
      unmounted = true;
      for (const eff of effects) eff?.cleanup?.();
    },
  };
}

test('Hook & panel drive 1s local timer ticker, broadcast, briefing, and repeat reminders cleanly', async () => {
  const calls = [];
  let activeTimer = null;
  let reminders = [
    { id: 'rem_1', content: '吃早饭', time_expr: '早8点', repeat: 'daily', trigger_at_local: '2026-11-25 08:00:00', status: 'pending' },
  ];
  let events = [
    { seq: 1, turn_id: 'v1', event: 'stt', role: 'user', text: '早上好', source: 'voice', speaker_id: '方总', ts: 10 },
    { seq: 2, turn_id: 'b1', event: 'tts', role: 'user', text: '快递到了', source: 'broadcast', ts: 11 },
  ];

  const statusBody = () => ({
    ok: true,
    live_state: 'idle',
    emotion: 'happy',
    quiet_mode: false,
    volume: 65,
    role: 'xiaosuan',
    role_name: '小算伙伴',
    voice: 'xiaosuan',
    voice_name: '小何',
    pending_reminders: reminders.length,
    active_timer: activeTimer,
  });

  const ui = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', path: parsed.pathname, body });

      if (parsed.pathname === '/api/v1/agent/options') return { status: 404, json: async () => ({}) };
      if (parsed.pathname === '/api/status') return { status: 200, json: async () => statusBody() };
      if (parsed.pathname === '/api/transcript') return { status: 200, json: async () => ({ ok: true, live_state: 'idle', emotion: 'happy', events }) };
      if (parsed.pathname === '/api/persona') return { status: 200, json: async () => ({ ok: true, role: 'xiaosuan', voice: 'xiaosuan', roles: [], voices: [] }) };
      if (parsed.pathname === '/api/briefing') return { status: 200, json: async () => ({ ok: true, script: '今日晴朗。' }) };
      if (parsed.pathname === '/api/broadcast') {
        events = [...events, { seq: events.length + 1, turn_id: `b_${events.length}`, event: 'tts', role: 'user', text: body.text, source: 'broadcast', ts: 20 }];
        return { status: 200, json: async () => ({ ok: true }) };
      }
      if (parsed.pathname === '/api/reminders') return { status: 200, json: async () => ({ ok: true, reminders }) };
      if (parsed.pathname === '/api/reminders/add') {
        reminders = [...reminders, { id: 'rem_new', content: body.content, time_expr: body.time_expr, repeat: body.repeat || '', trigger_at_local: '2026-11-25 09:00:00', status: 'pending' }];
        return { status: 200, json: async () => ({ ok: true }) };
      }
      if (parsed.pathname === '/api/timers') return { status: 200, json: async () => ({ ok: true, active_timer: activeTimer }) };
      if (parsed.pathname === '/api/timers/start') {
        activeTimer = { id: 'tmr_focus', kind: body.kind, label: body.label || '专注', duration_sec: body.duration_sec, remaining_sec: body.duration_sec, state: 'running', auto_quiet: Boolean(body.auto_quiet) };
        return { status: 200, json: async () => ({ ok: true, active_timer: activeTimer }) };
      }
      if (parsed.pathname === '/api/timers/pause') {
        activeTimer = { ...activeTimer, state: 'paused' };
        return { status: 200, json: async () => ({ ok: true, active_timer: activeTimer }) };
      }
      if (parsed.pathname === '/api/timers/resume') {
        activeTimer = { ...activeTimer, state: 'running' };
        return { status: 200, json: async () => ({ ok: true, active_timer: activeTimer }) };
      }
      if (parsed.pathname === '/api/timers/cancel') {
        activeTimer = null;
        return { status: 200, json: async () => ({ ok: true }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });

  await ui.settle();
  ui.controller.setOpen(true);
  ui.render();
  await ui.settle();

  // 1. Chat tab: speaker_id chip + 传话 badge + broadcast toggle + 早报 quick popover.
  assert.ok(ui.find('control-voice-speaker-xs_user_v1'), 'voice bubble must display speaker_id chip');
  assert.ok(ui.find('control-voice-source-xs_user_b1'), 'broadcast bubble must display 传话 badge');
  assert.match(ui.copy, /方总/);
  assert.match(ui.copy, /传话/);

  ui.find('control-voice-quick-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-broadcast-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-input').props.onChangeText('准备开饭啦');
  ui.render();
  ui.find('control-voice-send-btn').props.onPress();
  await ui.settle();
  assert.ok(calls.some(c => c.path === '/api/broadcast' && c.body?.text === '准备开饭啦'));

  ui.find('control-voice-quick-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-quick-briefing').props.onPress();
  await ui.settle();
  assert.ok(calls.some(c => c.path === '/api/briefing'));

  // 2. Reminders subview via ··· menu: live Pomodoro 1-second local countdown ticker + pause/resume/cancel + repeat picker.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-tab-reminders').props.onPress();
  ui.render();
  await ui.settle();
  assert.ok(ui.find('control-voice-timer-bar'));
  assert.ok(ui.find('control-voice-reminder-repeat-badge-rem_1'));

  ui.find('control-voice-timer-start-pomodoro').props.onPress();
  await ui.settle();
  assert.equal(ui.find('control-voice-timer-readout').props.children, '专注 25:00');
  const timerCallsBeforeTick = calls.filter(c => c.path === '/api/timers').length;
  ui.advance(3_000);
  assert.equal(ui.find('control-voice-timer-readout').props.children, '专注 24:57', '1s local ticker must count down without polling :8770');
  assert.equal(calls.filter(c => c.path === '/api/timers').length, timerCallsBeforeTick, 'local ticker must not hammer /api/timers');

  ui.find('control-voice-timer-pause').props.onPress();
  await ui.settle();
  ui.advance(2_000);
  assert.ok(ui.find('control-voice-timer-resume'));
  ui.find('control-voice-timer-cancel').props.onPress();
  await ui.settle();
  assert.equal(ui.find('control-voice-timer-readout'), undefined);

  ui.find('control-voice-reminder-repeat-weekdays').props.onPress();
  ui.render();
  ui.find('control-voice-reminder-content-input').props.onChangeText('晨会');
  ui.render();
  ui.find('control-voice-reminder-add').props.onPress();
  await ui.settle();
  assert.ok(calls.some(c => c.path === '/api/reminders/add' && c.body?.content === '晨会' && c.body?.repeat === 'weekdays'));

  // Zero-jargon rendered copy sweep.
  assert.doesNotMatch(ui.copy, /暂未接入|仅作预览|暂不可用|清空上下文|AskMe|MemPalace|8770|8780|ONNX|Opus|TTS|ASR|EOT/);
  ui.unmount();
  assert.equal(ui.activeIntervals, 0, 'all intervals including 1s timer ticker must clean up on unmount');
});

test('readXiaosuanCapabilities, updateXiaosuanCapabilities, and additive /api/status capabilities parse cleanly with legacy fallback', async () => {
  const calls = [];
  let state = {
    profile: 'assistant',
    profile_name: '日常助手',
    profiles: [
      { id: 'assistant', name: '日常助手' },
      { id: 'host', name: '展厅迎宾' },
      { id: 'companion', name: '家庭陪伴' },
    ],
    modules: {
      robot_control: true,
      voice_walk: false,
      memory: true,
      info_reminders: true,
      vision_nav: false,
    },
    hardware: {
      camera: false,
      navigation: false,
      brainstem: true,
    },
    module_list: [
      { id: 'robot_control', name: '语音控狗', enabled: true, available: true, status_label: '已开' },
      { id: 'voice_walk', name: '语音走动', enabled: false, available: true, status_label: '已锁定', safety_lock: true },
      { id: 'memory', name: '长期记忆', enabled: true, available: true, status_label: '已开' },
      { id: 'info_reminders', name: '联网与提醒', enabled: true, available: true, status_label: '已开' },
      { id: 'vision_nav', name: '视觉与导航', enabled: false, available: false, status_label: '未接硬件' },
    ],
    memory_acl: {
      read_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
      write_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
      allow_voice_write: true,
    },
    overrides: {},
    has_overrides: false,
  };

  const target = {
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', origin: parsed.origin, path: parsed.pathname, body });

      if (parsed.pathname === '/api/status') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            live_state: 'idle',
            profile: state.profile,
            profile_name: state.profile_name,
            capabilities: {
              profile: state.profile,
              profile_name: state.profile_name,
              modules: state.modules,
              hardware: state.hardware,
              memory_acl: state.memory_acl,
              has_overrides: state.has_overrides,
            },
          }),
        };
      }
      if (parsed.pathname === '/api/capabilities' && (init.method ?? 'GET') === 'GET') {
        return { status: 200, json: async () => ({ ok: true, ...state }) };
      }
      if (parsed.pathname === '/api/capabilities' && init.method === 'POST') {
        if (body?.reset) {
          state = {
            ...state,
            modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: true, vision_nav: false },
            overrides: {},
            has_overrides: false,
          };
        } else if (body?.profile === 'host') {
          state = {
            ...state,
            profile: 'host',
            profile_name: '展厅迎宾',
            modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: false, vision_nav: false },
            memory_acl: {
              read_rooms: ['customer_knowledge', 'robot_behavior'],
              write_rooms: [],
              allow_voice_write: false,
            },
            overrides: {},
            has_overrides: false,
          };
        } else if (body?.overrides) {
          const nextMods = { ...state.modules, ...body.overrides };
          state = {
            ...state,
            modules: nextMods,
            overrides: { ...state.overrides, ...body.overrides },
            has_overrides: true,
          };
        }
        state.module_list = [
          { id: 'robot_control', name: '语音控狗', enabled: state.modules.robot_control, available: true, status_label: state.modules.robot_control ? '已开' : '已关' },
          { id: 'voice_walk', name: '语音走动', enabled: state.modules.voice_walk, available: state.modules.robot_control, status_label: state.modules.voice_walk ? '已解锁' : '已锁定', safety_lock: true },
          { id: 'memory', name: '长期记忆', enabled: state.modules.memory, available: true, status_label: state.modules.memory ? '已开' : '已关' },
          { id: 'info_reminders', name: '联网与提醒', enabled: state.modules.info_reminders, available: true, status_label: state.modules.info_reminders ? '已开' : '已关' },
          { id: 'vision_nav', name: '视觉与导航', enabled: false, available: false, status_label: '未接硬件' },
        ];
        return { status: 200, json: async () => ({ ok: true, ...state }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  };

  // Compact /api/status synthesizes moduleList & hardware availability cleanly.
  const statusSnap = await voiceService.fetchXiaosuanStatus(target);
  assert.equal(statusSnap.profile, 'assistant');
  assert.equal(statusSnap.profileName, '日常助手');
  assert.ok(statusSnap.capabilities);
  assert.equal(statusSnap.capabilities.modules.vision_nav, false);
  const statusVision = statusSnap.capabilities.moduleList.find(m => m.id === 'vision_nav');
  assert.equal(statusVision.available, false);
  assert.equal(statusVision.statusLabel, '未接硬件');

  // Full GET /api/capabilities
  const fullCaps = await voiceService.readXiaosuanCapabilities(target);
  assert.equal(fullCaps.profile, 'assistant');
  assert.equal(fullCaps.profiles.length, 3);
  assert.equal(fullCaps.hasOverrides, false);
  assert.deepEqual([...fullCaps.memoryAcl.readRooms], ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior']);

  // POST /api/capabilities profile switch -> host
  const switched = await voiceService.updateXiaosuanCapabilities(target, { profile: 'host' });
  assert.equal(switched.message, '已切迎宾');
  assert.equal(switched.capabilities.profile, 'host');
  assert.equal(switched.capabilities.profileName, '展厅迎宾');
  assert.equal(switched.capabilities.modules.info_reminders, false);
  assert.deepEqual([...switched.capabilities.memoryAcl.readRooms], ['customer_knowledge', 'robot_behavior']);
  assert.equal(switched.capabilities.memoryAcl.allowVoiceWrite, false);

  // POST /api/capabilities override -> info_reminders ON
  const toggled = await voiceService.updateXiaosuanCapabilities(target, { overrides: { info_reminders: true } });
  assert.equal(toggled.message, '联网与提醒开');
  assert.equal(toggled.capabilities.modules.info_reminders, true);
  assert.equal(toggled.capabilities.hasOverrides, true);

  // POST /api/capabilities reset
  const resetRes = await voiceService.updateXiaosuanCapabilities(target, { reset: true });
  assert.equal(resetRes.message, '已恢复默认');
  assert.equal(resetRes.capabilities.hasOverrides, false);

  // Empty mutation rejected
  await assert.rejects(() => voiceService.updateXiaosuanCapabilities(target, {}), err => err.code === 'config');

  // Legacy firmware without capabilities degrades with capabilities === null
  const legacyStatus = await voiceService.fetchXiaosuanStatus({
    origin: 'http://192.168.66.64:8770',
    allowLocalHttp: true,
    fetchImpl: async () => ({ status: 200, json: async () => ({ ok: true }) }),
  });
  assert.equal(legacyStatus.capabilities, null);
  assert.equal(legacyStatus.profile, 'assistant');
  assert.equal(legacyStatus.profileName, '日常助手');
  assert.ok(calls.every(c => c.origin === 'http://192.168.66.64:8770'));
});

test('3-role + 5-module dynamic UI hides disabled tabs/rail, enforces host memory ACL & HUD reminder isolation, and skips disabled polling', async () => {
  const calls = [];
  const profileDefaults = {
    assistant: {
      name: '日常助手',
      modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: true, vision_nav: false },
      acl: {
        read_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
        write_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
        allow_voice_write: true,
      },
    },
    host: {
      name: '展厅迎宾',
      modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: false, vision_nav: false },
      acl: {
        read_rooms: ['customer_knowledge', 'robot_behavior'],
        write_rooms: [],
        allow_voice_write: false,
      },
    },
    companion: {
      name: '家庭陪伴',
      modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: true, vision_nav: false },
      acl: {
        read_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
        write_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
        allow_voice_write: true,
      },
    },
  };

  let activeProfile = 'assistant';
  let overrides = {};
  let hardware = { camera: false, navigation: false, brainstem: true };

  const buildCapPayload = () => {
    const def = profileDefaults[activeProfile];
    const visionAvail = hardware.camera || hardware.navigation;
    const rawMods = { ...def.modules, ...overrides };
    const effective = {
      robot_control: Boolean(rawMods.robot_control),
      voice_walk: Boolean(rawMods.robot_control) && Boolean(rawMods.voice_walk),
      memory: Boolean(rawMods.memory),
      info_reminders: Boolean(rawMods.info_reminders),
      vision_nav: visionAvail ? Boolean(rawMods.vision_nav) : false,
    };
    const module_list = [
      { id: 'robot_control', name: '语音控狗', enabled: effective.robot_control, available: true, status_label: effective.robot_control ? '已开' : '已关' },
      { id: 'voice_walk', name: '语音走动', enabled: effective.voice_walk, available: effective.robot_control, status_label: effective.robot_control ? '' : '需开控狗', safety_lock: true },
      { id: 'memory', name: '长期记忆', enabled: effective.memory, available: true, status_label: effective.memory ? '已开' : '已关' },
      { id: 'info_reminders', name: '联网与提醒', enabled: effective.info_reminders, available: true, status_label: effective.info_reminders ? '已开' : '已关' },
      { id: 'vision_nav', name: '视觉与导航', enabled: effective.vision_nav, available: visionAvail, status_label: visionAvail ? (effective.vision_nav ? '已开' : '已关') : '未接硬件' },
    ];
    return {
      ok: true,
      profile: activeProfile,
      profile_name: def.name,
      profiles: [
        { id: 'assistant', name: '日常助手' },
        { id: 'host', name: '展厅迎宾' },
        { id: 'companion', name: '家庭陪伴' },
      ],
      modules: effective,
      hardware: { ...hardware },
      module_list,
      memory_acl: def.acl,
      overrides: { ...overrides },
      has_overrides: Object.keys(overrides).length > 0,
    };
  };

  const memories = [
    { id: 'm_user', text: '主人喝黑咖啡', room: 'user_long_term', pinned: true, updated_at: '2026-11-24T01:00:00Z' },
    { id: 'm_biz', text: '展厅营业时间早九晚六', room: 'customer_knowledge', pinned: false, updated_at: '2026-11-24T01:01:00Z' },
    { id: 'm_epi', text: '昨晚十点散步回家', room: 'episodic_events', pinned: false, updated_at: '2026-11-24T01:02:00Z' },
    { id: 'm_rule', text: '接待客人礼貌微笑', room: 'robot_behavior', pinned: false, updated_at: '2026-11-24T01:03:00Z' },
  ];

  const ui = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', path: parsed.pathname, body });

      if (parsed.pathname === '/api/v1/agent/options') return { status: 404, json: async () => ({}) };
      if (parsed.pathname === '/api/status') {
        const cap = buildCapPayload();
        return {
          status: 200,
          json: async () => ({
            ok: true,
            live_state: 'idle',
            emotion: 'happy',
            quiet_mode: false,
            volume: 65,
            pending_reminders: 3,
            profile: cap.profile,
            profile_name: cap.profile_name,
            capabilities: {
              profile: cap.profile,
              profile_name: cap.profile_name,
              modules: cap.modules,
              hardware: cap.hardware,
              memory_acl: cap.memory_acl,
              has_overrides: cap.has_overrides,
            },
          }),
        };
      }
      if (parsed.pathname === '/api/capabilities' && (init.method ?? 'GET') === 'GET') {
        return { status: 200, json: async () => buildCapPayload() };
      }
      if (parsed.pathname === '/api/capabilities' && init.method === 'POST') {
        if (body?.reset) {
          overrides = {};
        } else if (body?.profile && profileDefaults[body.profile]) {
          activeProfile = body.profile;
          overrides = {};
        } else if (body?.overrides) {
          overrides = { ...overrides, ...body.overrides };
        }
        return { status: 200, json: async () => buildCapPayload() };
      }
      if (parsed.pathname === '/api/transcript') return { status: 200, json: async () => ({ ok: true, events: [] }) };
      if (parsed.pathname === '/api/persona') return { status: 200, json: async () => ({ ok: true, role: 'xiaosuan', voice: 'xiaosuan', roles: [], voices: [] }) };
      if (parsed.pathname === '/api/memory/palace') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            memories,
            room_counts: { user_long_term: 1, customer_knowledge: 1, episodic_events: 1, robot_behavior: 1 },
          }),
        };
      }
      if (parsed.pathname === '/api/reminders') return { status: 200, json: async () => ({ ok: true, reminders: [] }) };
      if (parsed.pathname === '/api/timers') return { status: 200, json: async () => ({ ok: true, active_timer: null }) };
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });

  await ui.settle();
  ui.controller.setOpen(true);
  ui.render();
  await ui.settle();

  // 1. Default assistant (日常助手): minimal header role label, ··· menu exposes 长期记忆/日程提醒/能力与声音, + popover hides 看看前面 when vision_nav is OFF.
  assert.equal(ui.find('control-voice-role-pill-label').props.children, '日常助手');
  assert.equal(ui.find('control-voice-override-dot'), undefined);
  assert.equal(ui.controller.pendingRemindersCount, 3);

  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-tab-memory'));
  assert.ok(ui.find('control-voice-tab-reminders'));
  assert.ok(ui.find('control-voice-menu-config'));

  ui.find('control-voice-quick-toggle').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-quick-查看状态'));
  assert.ok(ui.find('control-voice-quick-打招呼'));
  assert.ok(ui.find('control-voice-quick-坐下'));
  assert.ok(ui.find('control-voice-quick-今天天气'));
  assert.ok(ui.find('control-voice-quick-briefing'));
  assert.equal(ui.find('control-voice-quick-看看前面'), undefined, '看看前面 must be hidden when vision_nav is OFF');

  // 2. Open Role popover -> shows 3 role options cleanly.
  ui.find('control-voice-style-toggle').props.onPress();
  ui.render();
  await ui.settle();
  assert.ok(ui.find('control-voice-role-popover'));
  assert.ok(ui.find('control-voice-profile-assistant'));
  assert.ok(ui.find('control-voice-profile-host'));
  assert.ok(ui.find('control-voice-profile-companion'));

  // 3. Open 能力与声音 subview via ··· -> 5 modules; vision_nav shows 未接硬件 badge (NO fake toggle!); 恢复默认 hidden.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-menu-config').props.onPress();
  ui.render();
  await ui.settle();
  assert.ok(ui.find('control-voice-drawer-capabilities-view'));
  assert.ok(ui.find('control-voice-cap-toggle-robot_control'));
  assert.ok(ui.find('control-voice-cap-toggle-voice_walk'));
  assert.ok(ui.find('control-voice-cap-toggle-memory'));
  assert.ok(ui.find('control-voice-cap-toggle-info_reminders'));
  assert.equal(ui.find('control-voice-cap-toggle-vision_nav'), undefined, 'unavailable vision_nav must NOT render a fake toggle');
  assert.equal(ui.find('control-voice-cap-status-vision_nav').props.children.props.children, '未接硬件');
  assert.equal(ui.find('control-voice-cap-reset'), undefined, '恢复默认 must stay hidden when hasOverrides is false');

  // 4. Unified 4-char memory labels + writable add/edit/pin/delete controls in 日常助手 mode.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-tab-memory').props.onPress();
  ui.render();
  await ui.settle();
  assert.match(ui.copy, /人物画像/);
  assert.match(ui.copy, /业务知识/);
  assert.match(ui.copy, /过往记录/);
  assert.match(ui.copy, /交互规范/);
  assert.ok(ui.find('control-voice-memory-item-m_user'));
  assert.ok(ui.find('control-voice-memory-item-m_biz'));
  assert.ok(ui.find('control-voice-memory-add-bar'), 'writable assistant mode must show add bar');
  assert.ok(ui.find('control-voice-memory-pin-m_biz'));
  assert.ok(ui.find('control-voice-memory-edit-m_biz'));
  assert.ok(ui.find('control-voice-memory-delete-m_biz'));

  // 5. Switch to 展厅迎宾 (host) via Role popover -> hides 日程提醒, zeroes pendingRemindersCount, filters memory ACL to 业务知识 + 交互规范 ONLY, hides write controls.
  ui.find('control-voice-subview-back').props.onPress();
  ui.render();
  ui.find('control-voice-style-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-profile-host').props.onPress();
  await ui.settle();
  assert.equal(ui.find('control-voice-role-pill-label').props.children, '展厅迎宾');
  assert.equal(ui.controller.pendingRemindersCount, 0, 'host mode must expose pendingRemindersCount = 0 so no private badge leaks on HUD');
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-tab-reminders'), undefined, '提醒 item hidden in host mode');
  assert.equal(ui.find('control-voice-memory-count').props.children.props.children, '2', 'memory count badge must exclude hidden private rooms');
  ui.find('control-voice-tab-memory').props.onPress();
  ui.render();
  await ui.settle();
  assert.equal(ui.find('control-voice-memory-filter-user_long_term'), undefined, 'host mode must hide 人物画像 filter');
  assert.equal(ui.find('control-voice-memory-filter-episodic_events'), undefined, 'host mode must hide 过往记录 filter');
  assert.ok(ui.find('control-voice-memory-filter-customer_knowledge'));
  assert.ok(ui.find('control-voice-memory-filter-robot_behavior'));
  assert.equal(ui.find('control-voice-memory-item-m_user'), undefined, 'host mode must filter out private user_long_term items');
  assert.equal(ui.find('control-voice-memory-item-m_epi'), undefined, 'host mode must filter out private episodic_events items');
  assert.ok(ui.find('control-voice-memory-item-m_biz'));
  assert.ok(ui.find('control-voice-memory-item-m_rule'));
  assert.equal(ui.find('control-voice-memory-add-bar'), undefined, 'read-only host mode must hide add bar when writeRooms=[]');
  assert.equal(ui.find('control-voice-memory-pin-m_biz'), undefined, 'read-only host mode must hide pin button');
  assert.equal(ui.find('control-voice-memory-edit-m_biz'), undefined, 'read-only host mode must hide edit button');
  assert.equal(ui.find('control-voice-memory-delete-m_biz'), undefined, 'read-only host mode must hide delete button');
  assert.equal(calls.filter(c => c.path === '/api/reminders' || c.path === '/api/timers').length, 0, 'must never poll reminders/timers when info_reminders is OFF');

  // 6. Switch to 家庭陪伴 (companion) -> restores memory write controls and 日程提醒.
  ui.find('control-voice-subview-back').props.onPress();
  ui.render();
  ui.find('control-voice-style-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-profile-companion').props.onPress();
  await ui.settle();
  assert.equal(ui.find('control-voice-role-pill-label').props.children, '家庭陪伴');
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-tab-reminders'));
  ui.find('control-voice-tab-memory').props.onPress();
  ui.render();
  await ui.settle();
  assert.ok(ui.find('control-voice-memory-add-bar'), 'writable companion mode restores add bar');
  assert.ok(ui.find('control-voice-memory-edit-m_biz'), 'writable companion mode restores per-card actions');

  // 7. Turn OFF memory switch in 能力与声音 -> hides 长期记忆 menu item, shows 恢复默认 + override dot on chat header.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-menu-config').props.onPress();
  ui.render();
  ui.find('control-voice-cap-toggle-memory').props.onPress();
  await ui.settle();
  assert.ok(ui.find('control-voice-cap-reset'), '恢复默认 must appear when hasOverrides is true');
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-tab-memory'), undefined);
  ui.find('control-voice-subview-back').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-override-dot'), 'header must show subtle override dot when custom overrides exist');

  // 8. Reset overrides -> restores memory default and clears override dot + 恢复默认.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-menu-config').props.onPress();
  ui.render();
  ui.find('control-voice-cap-reset').props.onPress();
  await ui.settle();
  assert.equal(ui.find('control-voice-cap-reset'), undefined);
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-tab-memory'));

  // 9. Hardware attached (camera=true) + enable vision_nav -> exposes 看看前面 quick prompt!
  hardware = { camera: true, navigation: false, brainstem: true };
  ui.find('control-voice-cap-toggle-info_reminders').props.onPress();
  await ui.settle();
  assert.ok(ui.find('control-voice-cap-toggle-vision_nav'), 'camera attached exposes real vision_nav toggle');
  assert.equal(ui.find('control-voice-cap-status-vision_nav'), undefined);
  ui.find('control-voice-cap-toggle-vision_nav').props.onPress();
  await ui.settle();
  ui.find('control-voice-subview-back').props.onPress();
  ui.render();
  ui.find('control-voice-quick-toggle').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-quick-看看前面'));

  // 10. Turn OFF remaining switches -> memory & reminders items hide cleanly, quick prompts hide cleanly.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-menu-config').props.onPress();
  ui.render();
  ui.find('control-voice-cap-toggle-vision_nav').props.onPress();
  await ui.settle();
  ui.find('control-voice-cap-toggle-memory').props.onPress();
  await ui.settle();
  ui.find('control-voice-cap-toggle-robot_control').props.onPress();
  await ui.settle();
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-tab-memory'), undefined);
  assert.equal(ui.find('control-voice-tab-reminders'), undefined);
  ui.find('control-voice-subview-back').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-walk-shield'), undefined, 'walk shield hides when robot_control is OFF');

  // 11. Strict zero-jargon / zero-fake-wall check across rendered copy.
  assert.doesNotMatch(ui.copy, /暂未接入|仅作预览|暂不可用|清空上下文|AskMe|MemPalace|8770|8780|ONNX|Opus|TTS|ASR|EOT|ACL/);
  ui.unmount();
  assert.equal(ui.activeIntervals, 0);
});

test('Memory tab restricts add/edit room pickers and per-card write actions strictly to memoryAcl.writeRooms', async () => {
  const calls = [];
  const cap = {
    ok: true,
    profile: 'host',
    profile_name: '展厅迎宾',
    profiles: [
      { id: 'assistant', name: '日常助手' },
      { id: 'host', name: '展厅迎宾' },
      { id: 'companion', name: '家庭陪伴' },
    ],
    modules: { robot_control: true, voice_walk: false, memory: true, info_reminders: false, vision_nav: false },
    hardware: { camera: false, navigation: false, brainstem: true },
    module_list: [
      { id: 'robot_control', name: '语音控狗', enabled: true, available: true, status_label: '已开' },
      { id: 'voice_walk', name: '语音走动', enabled: false, available: true, status_label: '已锁定', safety_lock: true },
      { id: 'memory', name: '长期记忆', enabled: true, available: true, status_label: '已开' },
      { id: 'info_reminders', name: '联网与提醒', enabled: false, available: true, status_label: '已关' },
      { id: 'vision_nav', name: '视觉与导航', enabled: false, available: false, status_label: '未接硬件' },
    ],
    memory_acl: {
      read_rooms: ['customer_knowledge', 'robot_behavior'],
      write_rooms: ['customer_knowledge'],
      allow_voice_write: false,
    },
    overrides: {},
    has_overrides: false,
  };
  const ui = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', path: parsed.pathname, body });
      if (parsed.pathname === '/api/v1/agent/options') return { status: 404, json: async () => ({}) };
      if (parsed.pathname === '/api/status') {
        return { status: 200, json: async () => ({ ok: true, live_state: 'idle', profile: 'host', profile_name: '展厅迎宾', capabilities: cap }) };
      }
      if (parsed.pathname === '/api/capabilities') return { status: 200, json: async () => cap };
      if (parsed.pathname === '/api/transcript') return { status: 200, json: async () => ({ ok: true, events: [] }) };
      if (parsed.pathname === '/api/persona') return { status: 200, json: async () => ({ ok: true, roles: [], voices: [] }) };
      if (parsed.pathname === '/api/memory/palace') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            memories: [
              { id: 'm_biz', text: '产品参数表', room: 'customer_knowledge', pinned: false, updated_at: '2026-11-24T01:00:00Z' },
              { id: 'm_rule', text: '保持微笑', room: 'robot_behavior', pinned: false, updated_at: '2026-11-24T01:01:00Z' },
            ],
            room_counts: { user_long_term: 0, customer_knowledge: 1, episodic_events: 0, robot_behavior: 1 },
          }),
        };
      }
      if (parsed.pathname === '/api/memory/add') return { status: 200, json: async () => ({ ok: true, message: '已记住' }) };
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });

  await ui.settle();
  ui.controller.setOpen(true);
  ui.render();
  await ui.settle();

  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-tab-memory').props.onPress();
  ui.render();
  await ui.settle();

  // Writable room card shows pin/edit/delete; read-only room card hides them.
  assert.ok(ui.find('control-voice-memory-item-m_biz'));
  assert.ok(ui.find('control-voice-memory-pin-m_biz'));
  assert.ok(ui.find('control-voice-memory-edit-m_biz'));
  assert.ok(ui.find('control-voice-memory-delete-m_biz'));
  assert.ok(ui.find('control-voice-memory-item-m_rule'));
  assert.equal(ui.find('control-voice-memory-pin-m_rule'), undefined);
  assert.equal(ui.find('control-voice-memory-edit-m_rule'), undefined);
  assert.equal(ui.find('control-voice-memory-delete-m_rule'), undefined);

  // Add bar room selector stays locked to writable rooms only (业务知识).
  assert.ok(ui.find('control-voice-memory-add-bar'));
  assert.equal(ui.find('control-voice-memory-room-select').props.accessibilityLabel, '分类 业务知识');
  ui.find('control-voice-memory-room-select').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-memory-room-select').props.accessibilityLabel, '分类 业务知识');
  ui.find('control-voice-memory-input').props.onChangeText('新品发布会');
  ui.render();
  ui.find('control-voice-memory-add').props.onPress();
  await ui.settle();
  assert.ok(calls.some(c => c.path === '/api/memory/add' && c.body?.room === 'customer_knowledge' && c.body?.text === '新品发布会'));

  // Edit room picker also stays restricted to writeRooms only.
  ui.find('control-voice-memory-edit-m_biz').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-memory-edit-room').props.accessibilityLabel, '分类 业务知识');
  ui.find('control-voice-memory-edit-room').props.onPress();
  ui.render();
  assert.equal(ui.find('control-voice-memory-edit-room').props.accessibilityLabel, '分类 业务知识');
  ui.unmount();
});

test('voice_walk safety lock contract defaults false, parses safety_lock & status labels, and returns concise walk toasts', async () => {
  assert.deepEqual([...voiceService.CAPABILITY_MODULE_ORDER], [
    'robot_control',
    'voice_walk',
    'memory',
    'info_reminders',
    'vision_nav',
  ]);
  assert.equal(voiceService.CAPABILITY_MODULE_LABELS.voice_walk, '语音走动');
  assert.equal(voiceService.DEFAULT_LEGACY_CAPABILITIES.modules.voice_walk, false);
  const legacyWalk = voiceService.DEFAULT_LEGACY_CAPABILITIES.moduleList[1];
  assert.equal(legacyWalk.id, 'voice_walk');
  assert.equal(legacyWalk.name, '语音走动');
  assert.equal(legacyWalk.enabled, false);
  assert.equal(legacyWalk.statusLabel, '已锁定');
  assert.equal(legacyWalk.safetyLock, true);

  for (const profile of ['assistant', 'host', 'companion']) {
    const parsed = voiceService.parseRobotCapabilitiesPayload({ profile });
    assert.equal(parsed.modules.voice_walk, false, `${profile} must default voice_walk to false`);
    const entry = parsed.moduleList[1];
    assert.equal(entry.id, 'voice_walk');
    assert.equal(entry.enabled, false);
    assert.equal(entry.available, true);
    assert.equal(entry.statusLabel, '已锁定');
    assert.equal(entry.safetyLock, true);
  }

  // When robot_control is OFF, voice_walk MUST remain locked & unavailable with crisp 需开控狗 label.
  const lockedByRobotOff = voiceService.parseRobotCapabilitiesPayload({
    profile: 'assistant',
    modules: { robot_control: false, voice_walk: true },
    module_list: [
      { id: 'robot_control', name: '语音控狗', enabled: false, available: true, status_label: '已关' },
      { id: 'voice_walk', name: '语音走动', enabled: false, available: false, status_label: '需开控狗', safety_lock: true },
    ],
  });
  assert.equal(lockedByRobotOff.modules.robot_control, false);
  assert.equal(lockedByRobotOff.modules.voice_walk, false);
  assert.equal(lockedByRobotOff.moduleList[1].available, false);
  assert.equal(lockedByRobotOff.moduleList[1].enabled, false);
  assert.equal(lockedByRobotOff.moduleList[1].statusLabel, '需开控狗');
  assert.equal(lockedByRobotOff.moduleList[1].safetyLock, true);

  const calls = [];
  let walkArmed = false;
  const target = {
    origin: 'http://192.168.66.64:5050',
    allowLocalHttp: true,
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', path: parsed.pathname, body });
      if (parsed.pathname === '/api/capabilities' && init.method === 'POST') {
        if (typeof body?.overrides?.voice_walk === 'boolean') {
          walkArmed = body.overrides.voice_walk;
        }
        return {
          status: 200,
          json: async () => ({
            ok: true,
            profile: 'assistant',
            profile_name: '日常助手',
            modules: {
              robot_control: true,
              voice_walk: walkArmed,
              memory: true,
              info_reminders: true,
              vision_nav: false,
            },
            module_list: [
              { id: 'robot_control', name: '语音控狗', enabled: true, available: true, status_label: '已开' },
              { id: 'voice_walk', name: '语音走动', enabled: walkArmed, available: true, status_label: '', safety_lock: true },
              { id: 'memory', name: '长期记忆', enabled: true, available: true, status_label: '已开' },
              { id: 'info_reminders', name: '联网与提醒', enabled: true, available: true, status_label: '已开' },
              { id: 'vision_nav', name: '视觉与导航', enabled: false, available: false, status_label: '未接硬件' },
            ],
            overrides: {},
            has_overrides: false,
          }),
        };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  };

  const armedRes = await voiceService.updateXiaosuanCapabilities(target, { overrides: { voice_walk: true } });
  assert.equal(armedRes.message, '走动已开启');
  assert.equal(armedRes.capabilities.modules.voice_walk, true);
  assert.equal(armedRes.capabilities.moduleList[1].enabled, true);
  assert.equal(armedRes.capabilities.moduleList[1].statusLabel, '已解锁');
  assert.equal(armedRes.capabilities.moduleList[1].safetyLock, true);

  const lockedRes = await voiceService.updateXiaosuanCapabilities(target, { overrides: { voice_walk: false } });
  assert.equal(lockedRes.message, '走动已锁定');
  assert.equal(lockedRes.capabilities.modules.voice_walk, false);
  assert.equal(lockedRes.capabilities.moduleList[1].enabled, false);
  assert.equal(lockedRes.capabilities.moduleList[1].statusLabel, '已锁定');
  assert.equal(calls.length, 2);
});

test('voice_walk safety lock UI renders under 语音控狗, toggles 已锁定/已解锁 with toast, auto-disarms on status update/profile switch, and hides cleanly when robot_control is OFF', async () => {
  const calls = [];
  let activeProfile = 'assistant';
  let robotControlOn = true;
  let voiceWalkArmed = false;
  let forceWalkUnavailable = false;
  const profileNames = { assistant: '日常助手', host: '展厅迎宾', companion: '家庭陪伴' };

  const buildCap = () => {
    const walkAvail = robotControlOn && !forceWalkUnavailable;
    const walkEnabled = walkAvail && voiceWalkArmed;
    return {
      ok: true,
      profile: activeProfile,
      profile_name: profileNames[activeProfile],
      profiles: [
        { id: 'assistant', name: '日常助手' },
        { id: 'host', name: '展厅迎宾' },
        { id: 'companion', name: '家庭陪伴' },
      ],
      modules: {
        robot_control: robotControlOn,
        voice_walk: walkEnabled,
        memory: true,
        info_reminders: activeProfile !== 'host',
        vision_nav: false,
      },
      hardware: { camera: false, navigation: false, brainstem: true },
      module_list: [
        { id: 'robot_control', name: '语音控狗', enabled: robotControlOn, available: true, status_label: robotControlOn ? '已开' : '已关' },
        { id: 'voice_walk', name: '语音走动', enabled: walkEnabled, available: walkAvail, status_label: walkAvail ? '' : '需开控狗', safety_lock: true },
        { id: 'memory', name: '长期记忆', enabled: true, available: true, status_label: '已开' },
        { id: 'info_reminders', name: '联网与提醒', enabled: activeProfile !== 'host', available: true, status_label: activeProfile !== 'host' ? '已开' : '已关' },
        { id: 'vision_nav', name: '视觉与导航', enabled: false, available: false, status_label: '未接硬件' },
      ],
      memory_acl: {
        read_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
        write_rooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'],
        allow_voice_write: true,
      },
      overrides: robotControlOn ? {} : { robot_control: false },
      has_overrides: !robotControlOn,
    };
  };

  const ui = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', path: parsed.pathname, body });

      if (parsed.pathname === '/api/v1/agent/options') return { status: 404, json: async () => ({}) };
      if (parsed.pathname === '/api/status') {
        const cap = buildCap();
        return {
          status: 200,
          json: async () => ({
            ok: true,
            live_state: 'idle',
            emotion: 'neutral',
            profile: cap.profile,
            profile_name: cap.profile_name,
            capabilities: {
              profile: cap.profile,
              profile_name: cap.profile_name,
              modules: cap.modules,
              hardware: cap.hardware,
              module_list: cap.module_list,
              memory_acl: cap.memory_acl,
              has_overrides: cap.has_overrides,
            },
          }),
        };
      }
      if (parsed.pathname === '/api/transcript') {
        const cap = buildCap();
        return {
          status: 200,
          json: async () => ({
            ok: true,
            live_state: 'idle',
            emotion: 'neutral',
            events: [],
            profile: cap.profile,
            profile_name: cap.profile_name,
            capabilities: {
              profile: cap.profile,
              profile_name: cap.profile_name,
              modules: cap.modules,
              hardware: cap.hardware,
              module_list: cap.module_list,
              memory_acl: cap.memory_acl,
              has_overrides: cap.has_overrides,
            },
          }),
        };
      }
      if (parsed.pathname === '/api/capabilities' && (init.method ?? 'GET') === 'GET') {
        return { status: 200, json: async () => buildCap() };
      }
      if (parsed.pathname === '/api/capabilities' && init.method === 'POST') {
        if (body?.reset) {
          robotControlOn = true;
          voiceWalkArmed = false;
        } else if (body?.profile && profileNames[body.profile]) {
          activeProfile = body.profile;
          robotControlOn = true;
          voiceWalkArmed = false;
        } else if (body?.overrides) {
          if (typeof body.overrides.robot_control === 'boolean') {
            robotControlOn = body.overrides.robot_control;
            if (!robotControlOn) voiceWalkArmed = false;
          }
          if (typeof body.overrides.voice_walk === 'boolean') {
            voiceWalkArmed = robotControlOn ? body.overrides.voice_walk : false;
          }
        }
        return { status: 200, json: async () => buildCap() };
      }
      if (parsed.pathname === '/api/persona') return { status: 200, json: async () => ({ ok: true, roles: [], voices: [] }) };
      if (parsed.pathname === '/api/estop' && init.method === 'POST') {
        voiceWalkArmed = false;
        return { status: 200, json: async () => ({ ok: true, capabilities: buildCap() }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });

  await ui.settle();
  ui.controller.setOpen(true);
  ui.render();
  await ui.settle();

  // 1. Open ··· -> 能力与声音: 语音走动 appears right beneath 语音控狗 and starts 已锁定.
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-menu-config').props.onPress();
  ui.render();
  await ui.settle();

  const capListNode = ui.find('control-voice-drawer-capabilities-view');
  const capRowsContainer = capListNode.props.children[1];
  const rowIds = capRowsContainer.props.children.filter(Boolean).map(n => n.props.testID);
  assert.equal(rowIds[0], 'control-voice-cap-row-robot_control');
  assert.equal(rowIds[1], 'control-voice-cap-row-voice_walk', '语音走动 must render directly beneath 语音控狗');
  assert.equal(ui.controller.capabilities.modules.voice_walk, false);
  const walkToggleInitial = ui.find('control-voice-cap-toggle-voice_walk');
  assert.equal(walkToggleInitial.props.accessibilityState.checked, false);
  assert.equal(walkToggleInitial.props.children.props.children, '已锁定');

  // 2. Toggle voice_walk ON -> POST /api/capabilities, 已解锁 + 走动已开启 toast + amber indicator on chat header.
  walkToggleInitial.props.onPress();
  await ui.settle();
  assert.ok(calls.some(c => c.method === 'POST' && c.path === '/api/capabilities' && c.body?.overrides?.voice_walk === true));
  assert.equal(ui.controller.capabilities.modules.voice_walk, true);
  assert.equal(ui.controller.noticeText, '走动已开启');
  const walkToggleOn = ui.find('control-voice-cap-toggle-voice_walk');
  assert.equal(walkToggleOn.props.accessibilityState.checked, true);
  assert.equal(walkToggleOn.props.children.props.children, '已解锁');
  ui.find('control-voice-subview-back').props.onPress();
  ui.render();
  assert.ok(ui.find('control-voice-walk-unlocked-indicator'), 'amber unlocked indicator must show when voice_walk is ON');

  // 2b. In-chat walk shield popover toggles voice_walk OFF -> 已锁定 + 走动已锁定 toast.
  ui.find('control-voice-walk-shield').props.onPress();
  ui.render();
  ui.find('control-voice-walk-quick-toggle').props.onPress();
  await ui.settle();
  assert.ok(calls.some(c => c.method === 'POST' && c.path === '/api/capabilities' && c.body?.overrides?.voice_walk === false));
  assert.equal(ui.controller.capabilities.modules.voice_walk, false);
  assert.equal(ui.controller.noticeText, '走动已锁定');
  assert.equal(ui.find('control-voice-walk-unlocked-indicator'), undefined);

  // 3. onEstopVoice fires POST /api/estop and immediately disarms voice_walk.
  ui.find('control-voice-walk-shield').props.onPress();
  ui.render();
  ui.find('control-voice-walk-quick-toggle').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, true);
  ui.controller.onEstopVoice();
  await ui.settle();
  assert.ok(calls.some(c => c.method === 'POST' && c.path === '/api/estop'));
  assert.equal(ui.controller.capabilities.modules.voice_walk, false);

  // 4. Auto-disarm on profile switch: unlock voice_walk, switch to host -> immediately locked.
  ui.find('control-voice-walk-shield').props.onPress();
  ui.render();
  ui.find('control-voice-walk-quick-toggle').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, true);
  ui.find('control-voice-style-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-profile-host').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, false, 'profile switch must auto-disarm voice_walk');
  assert.equal(ui.find('control-voice-walk-unlocked-indicator'), undefined);

  // 5. Auto-disarm reflected on foreground transcript poll (e.g. server-side estop).
  ui.find('control-voice-walk-shield').props.onPress();
  ui.render();
  ui.find('control-voice-walk-quick-toggle').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, true);
  voiceWalkArmed = false; // Simulate estop disarm on robot
  ui.advance(1_200);
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, false, 'status update on poll must reflect estop auto-disarm');
  assert.equal(ui.find('control-voice-walk-unlocked-indicator'), undefined);

  // 6. Auto-disarm reflected on background /api/status poll while panel is collapsed.
  ui.find('control-voice-walk-shield').props.onPress();
  ui.render();
  ui.find('control-voice-walk-quick-toggle').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, true);
  ui.controller.setOpen(false);
  ui.render();
  voiceWalkArmed = false; // Simulate estop disarm while collapsed
  ui.advance(2_500);
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, false, 'collapsed /api/status poll must reflect auto-disarm');

  // 7. Turning robot_control OFF auto-disarms & cleanly hides 语音走动 (zero fake toggle wall!).
  ui.controller.setOpen(true);
  ui.render();
  await ui.settle();
  ui.find('control-voice-more-toggle').props.onPress();
  ui.render();
  ui.find('control-voice-menu-config').props.onPress();
  ui.render();
  await ui.settle();
  ui.find('control-voice-cap-toggle-voice_walk').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.voice_walk, true);

  ui.find('control-voice-cap-toggle-robot_control').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.robot_control, false);
  assert.equal(ui.controller.capabilities.modules.voice_walk, false);
  assert.equal(ui.find('control-voice-cap-row-voice_walk'), undefined, '语音走动 must hide cleanly when robot_control is OFF');
  assert.equal(ui.find('control-voice-cap-toggle-voice_walk'), undefined);
  assert.equal(ui.controller.capabilities.moduleList.find(m => m.id === 'voice_walk').statusLabel, '需开控狗');

  // Re-enabling robot_control brings 语音走动 back in locked state (never auto-re-arms!).
  ui.find('control-voice-cap-toggle-robot_control').props.onPress();
  await ui.settle();
  assert.equal(ui.controller.capabilities.modules.robot_control, true);
  assert.equal(ui.controller.capabilities.modules.voice_walk, false);
  assert.ok(ui.find('control-voice-cap-row-voice_walk'));
  assert.equal(ui.find('control-voice-cap-toggle-voice_walk').props.children.props.children, '已锁定');

  // 8. If backend explicitly marks voice_walk unavailable while robot_control is ON, render crisp 4-char 需开控狗 badge with NO toggle.
  forceWalkUnavailable = true;
  ui.advance(1_200);
  await ui.settle();
  assert.equal(ui.find('control-voice-cap-toggle-voice_walk'), undefined, 'unavailable voice_walk must never render a fake toggle');
  assert.equal(ui.find('control-voice-cap-status-voice_walk').props.children.props.children, '需开控狗');

  // 9. Strict zero-jargon / zero-lecturing copy sweep.
  assert.doesNotMatch(ui.copy, /暂未接入|仅作预览|暂不可用|清空上下文|AskMe|MemPalace|8770|8780|ONNX|Opus|TTS|ASR|EOT|ACL|（|）|\(|\)/);
  ui.unmount();
  assert.equal(ui.activeIntervals, 0);
});

test('probeLingtuVoiceService prefers :8770 voice service when both :8770 and :5050 agent options respond', async () => {
  const seen = [];
  const bothUp = await voiceService.probeLingtuVoiceService({
    origin: 'http://192.168.66.13:5050',
    allowLocalHttp: true,
    fetchImpl: async (url) => {
      seen.push(url);
      if (url.endsWith(':8770/api/status')) {
        return { status: 200, json: async () => ({ ok: true, connected: true, voice_online: true, role: 'xiaosuan' }) };
      }
      if (url.endsWith(':5050/api/v1/agent/options')) {
        return { status: 200, json: async () => ({ available: true, default_model: 'kimi-k3.1-pro' }) };
      }
      return { status: 404, json: async () => ({}) };
    },
  });
  assert.equal(bothUp.mode, 'xiaosuan');
  assert.equal(bothUp.serviceOrigin, 'http://192.168.66.13:8770');
  assert.deepEqual(seen, ['http://192.168.66.13:8770/api/status']);

  // Falls back cleanly to :5050 conversation when :8770 is unreachable.
  const fallback = await voiceService.probeLingtuVoiceService({
    origin: 'http://192.168.66.13:5050',
    allowLocalHttp: true,
    fetchImpl: async (url) => {
      if (url.endsWith(':8770/api/status')) throw new Error('ECONNREFUSED');
      if (url.endsWith(':5050/api/v1/agent/options')) {
        return { status: 200, json: async () => ({ available: true, default_model: 'kimi-k3.1-pro' }) };
      }
      return { status: 404, json: async () => ({}) };
    },
  });
  assert.equal(fallback.mode, 'conversation');
  assert.equal(fallback.serviceOrigin, 'http://192.168.66.13:5050');
  assert.equal(fallback.defaultModel, 'kimi-k3.1-pro');
});

test('sound_config and earcon preview APIs sync with /api/status, /api/sound_config, /api/earcon and settings UI', async () => {
  const calls = [];
  let soundState = {
    safety_alerts: true,
    voice_cues: true,
    motion_nav_mode: 'off',
    obstacle_chimes: false,
    thinking_cues: false,
  };

  const ui = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ method: init.method ?? 'GET', path: parsed.pathname, body });

      if (parsed.pathname === '/api/status') {
        return {
          status: 200,
          json: async () => ({
            ok: true,
            live_state: 'idle',
            emotion: 'neutral',
            quiet_mode: false,
            volume: 70,
            sound_config: soundState,
          }),
        };
      }
      if (parsed.pathname === '/api/sound_config' && (init.method ?? 'GET') === 'GET') {
        return { status: 200, json: async () => ({ ok: true, ...soundState }) };
      }
      if (parsed.pathname === '/api/sound_config' && init.method === 'POST') {
        soundState = { ...soundState, ...body };
        return { status: 200, json: async () => ({ ok: true, ...soundState }) };
      }
      if (parsed.pathname === '/api/earcon' && init.method === 'POST') {
        return { status: 200, json: async () => ({ ok: true, id: body.id, preview: body.preview }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });

  await ui.settle();
  assert.deepEqual({ ...ui.controller.soundConfig }, {
    safetyAlerts: true,
    voiceCues: true,
    motionNavMode: 'off',
    obstacleChimes: false,
    thinkingCues: false,
  });

  const updated = await ui.controller.onUpdateSoundConfig({ motionNavMode: 'tone', obstacleChimes: true });
  await ui.settle();
  assert.equal(updated, true);
  assert.equal(ui.controller.soundConfig.motionNavMode, 'tone');
  assert.equal(ui.controller.soundConfig.obstacleChimes, true);
  assert.ok(calls.some(c => c.path === '/api/sound_config' && c.method === 'POST' && c.body?.motion_nav_mode === 'tone' && c.body?.obstacle_chimes === true));

  const previewed = await ui.controller.onPreviewEarcon('wake_soft');
  await ui.settle();
  assert.equal(previewed, true);
  assert.ok(calls.some(c => c.path === '/api/earcon' && c.method === 'POST' && c.body?.id === 'wake_soft' && c.body?.preview === true));

  // Sound preset resolution & 6-cue audition catalog stay consistent with sound_policy.py.
  assert.equal(voiceService.resolveXiaosuanSoundPresetId(voiceService.XIAOSUAN_SOUND_PRESETS.quiet), 'quiet');
  assert.equal(voiceService.resolveXiaosuanSoundPresetId(voiceService.XIAOSUAN_SOUND_PRESETS.standard), 'standard');
  assert.equal(voiceService.resolveXiaosuanSoundPresetId(voiceService.XIAOSUAN_SOUND_PRESETS.full), 'full');
  assert.equal(voiceService.resolveXiaosuanSoundPresetId(ui.controller.soundConfig), 'custom');
  assert.deepEqual(
    Array.from(voiceService.XIAOSUAN_EARCON_PREVIEW_OPTIONS, item => item.id),
    ['wake_soft', 'ack_ding', 'goal_reached', 'obstacle_warn', 'battery_low', 'estop_alarm'],
  );

  // Settings UI exposes dedicated dog sound card with presets, volume, switches, and 6-cue audition grid without jargon.
  assert.ok(referenceUiSource.includes('control-setting-dog-sound-card'));
  assert.ok(referenceUiSource.includes('control-setting-dog-sound-presets'));
  assert.ok(referenceUiSource.includes('control-setting-dog-preset-'));
  assert.ok(referenceUiSource.includes('control-setting-dog-voice-cues'));
  assert.ok(referenceUiSource.includes('control-setting-dog-safety-alerts'));
  assert.ok(referenceUiSource.includes('control-setting-dog-motion-nav-tone'));
  assert.ok(referenceUiSource.includes('control-setting-dog-earcon-'));
  assert.ok(controlSource.includes('dogSoundConfig:'));
  assert.ok(controlSource.includes('onPreviewDogEarcon:'));
  assert.ok(controlSource.includes('activeDogEarconId'));

  ui.unmount();
  assert.equal(ui.activeIntervals, 0);
});

test('onSetDogVolume coalesces rapid slider drags and stale /api/status polls do not clobber optimistic audio mutations', async () => {
  const calls = [];
  let soundState = {
    safety_alerts: true,
    voice_cues: true,
    motion_nav_mode: 'off',
    obstacle_chimes: false,
    thinking_cues: false,
  };
  let quietState = false;
  let statusCallCount = 0;
  let releaseStaleStatus = null;

  const ui = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      const method = init.method ?? 'GET';
      calls.push({ method, path: parsed.pathname, body });

      if (parsed.pathname === '/api/status') {
        statusCallCount += 1;
        if (statusCallCount === 2) {
          return await new Promise(resolve => {
            releaseStaleStatus = resolve;
          });
        }
        return {
          status: 200,
          json: async () => ({
            ok: true,
            live_state: 'idle',
            emotion: 'neutral',
            quiet_mode: false,
            volume: 70,
            sound_config: soundState,
          }),
        };
      }
      if (parsed.pathname === '/api/volume' && method === 'POST') {
        return {
          status: 200,
          json: async () => ({ ok: true, volume: body.volume, quiet_mode: quietState }),
        };
      }
      if (parsed.pathname === '/api/quiet_mode' && method === 'POST') {
        quietState = body.enabled === true;
        return {
          status: 200,
          json: async () => ({ ok: true, enabled: quietState, quiet_mode: quietState, volume: 45 }),
        };
      }
      if (parsed.pathname === '/api/sound_config' && method === 'POST') {
        soundState = { ...soundState, ...body };
        return { status: 200, json: async () => ({ ok: true, ...soundState }) };
      }
      if (parsed.pathname === '/api/transcript') {
        return { status: 200, json: async () => ({ ok: true, live_state: 'idle', emotion: 'neutral', events: [] }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });

  await ui.settle();
  assert.equal(ui.controller.dogVolume, 70);
  assert.equal(ui.controller.quietMode, false);

  // Rapid slider drag: immediate optimistic state reaches 80 with 0 POSTs before 120ms debounce, then 1 POST with { volume: 80 }.
  const p1 = ui.controller.onSetDogVolume(30);
  const p2 = ui.controller.onSetDogVolume(50);
  const p3 = ui.controller.onSetDogVolume(80);
  ui.render();
  assert.equal(ui.controller.dogVolume, 80);
  assert.equal(calls.filter(c => c.path === '/api/volume').length, 0);

  ui.advance(150);
  await Promise.all([p1, p2, p3]);
  await ui.settle();

  const volumePosts = calls.filter(c => c.path === '/api/volume' && c.method === 'POST');
  assert.equal(volumePosts.length, 1);
  assert.deepEqual(volumePosts[0].body, { volume: 80 });
  assert.equal(ui.controller.dogVolume, 80);

  // Collapse panel to trigger a background /api/status poll (#2), hold it in flight, mutate all 3 controls, then resolve stale poll.
  ui.controller.setOpen(false);
  ui.render();
  ui.advance(2_500);
  assert.equal(typeof releaseStaleStatus, 'function', 'second /api/status poll should be held in flight');

  await ui.controller.onUpdateSoundConfig({ motionNavMode: 'voice' });
  await ui.controller.onToggleQuietMode();
  const pVol = ui.controller.onSetDogVolume(45);
  ui.advance(150);
  await pVol;
  await ui.settle();

  assert.equal(ui.controller.soundConfig.motionNavMode, 'voice');
  assert.equal(ui.controller.quietMode, true);
  assert.equal(ui.controller.dogVolume, 45);

  releaseStaleStatus({
    status: 200,
    json: async () => ({
      ok: true,
      live_state: 'idle',
      emotion: 'neutral',
      quiet_mode: false,
      volume: 70,
      sound_config: {
        safety_alerts: true,
        voice_cues: true,
        motion_nav_mode: 'off',
        obstacle_chimes: false,
        thinking_cues: false,
      },
    }),
  });
  await ui.settle();

  assert.equal(ui.controller.soundConfig.motionNavMode, 'voice', 'stale /api/status must not clobber soundConfig');
  assert.equal(ui.controller.quietMode, true, 'stale /api/status must not clobber quietMode');
  assert.equal(ui.controller.dogVolume, 45, 'stale /api/status must not clobber dogVolume');

  ui.unmount();
  assert.equal(ui.activeIntervals, 0);
});

test('Adversarial voice-chat regressions: single probe/conversation init, no offline connect storm, transcript preserves soundConfig, Android native speech survives AppState blur', async () => {
  // 1. Conversation mode must probe + createVoiceConversation EXACTLY ONCE (no self-abort / infinite creation loop).
  let optionsCalls = 0;
  let createConvCalls = 0;
  const convUi = mountVoicePanelHarness({
    fetchImpl: async (url, init = {}) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/api/v1/agent/options') {
        optionsCalls += 1;
        return {
          status: 200,
          json: async () => ({
            ok: true,
            available: true,
            default_model: 'lingtu-default',
            roles: [{ id: 'assistant', name: '助手' }],
            voices: [{ id: 'default', name: '默认' }],
          }),
        };
      }
      if (parsed.pathname === '/api/v1/agent/conversations' && init.method === 'POST') {
        createConvCalls += 1;
        return { status: 200, json: async () => ({ conversation_id: `conv_${createConvCalls}`, messages: [] }) };
      }
      if (parsed.pathname.startsWith('/api/v1/agent/conversations/')) {
        return { status: 200, json: async () => ({ conversation_id: 'conv_1', messages: [], turns: [], pending_approvals: [] }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
  });
  await convUi.settle();
  convUi.controller.setOpen(true);
  convUi.render();
  await convUi.settle();
  convUi.advance(4_000);
  await convUi.settle();
  assert.equal(optionsCalls, 1, 'connect effect must probe agent options once without self-aborting');
  assert.equal(createConvCalls, 1, 'connect effect must create conversation once without infinite creation storm');
  assert.equal(convUi.controller.phase, 'ready');
  convUi.unmount();

  // 2. Unreachable robot must settle in unavailable state with ZERO infinite connecting<->unavailable storm.
  let offlineProbes = 0;
  const offlineUi = mountVoicePanelHarness({
    fetchImpl: async () => {
      offlineProbes += 1;
      throw new Error('network down');
    },
  });
  await offlineUi.settle();
  offlineUi.controller.setOpen(true);
  offlineUi.render();
  await offlineUi.settle();
  const probesAfterOpen = offlineProbes;
  offlineUi.advance(5_000);
  await offlineUi.settle();
  assert.equal(offlineUi.controller.phase, 'unavailable');
  assert.equal(offlineProbes, probesAfterOpen, 'unavailable state must not re-trigger infinite connect loop');
  offlineUi.unmount();

  // 3. readXiaosuanVoiceTranscript must preserve soundConfig inside statusPatch instead of dropping it.
  const tx = await voiceService.readXiaosuanVoiceTranscript({
    origin: 'http://192.168.66.64:8770',
    allowLocalHttp: true,
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({
        ok: true,
        live_state: 'idle',
        sound_config: {
          safety_alerts: true,
          voice_cues: false,
          motion_nav_mode: 'voice',
          obstacle_chimes: true,
          thinking_cues: false,
        },
        events: [],
      }),
    }),
  });
  assert.equal(tx.statusPatch.soundConfig?.motionNavMode, 'voice', 'transcript statusPatch must keep soundConfig');
  assert.equal(tx.statusPatch.soundConfig?.voiceCues, false);

  // 4. Android native speech (system speech activity steals focus -> appActive=false) must NOT self-cancel!
  let resolveNativeRecognition;
  let abortedCount = 0;
  const slots = [];
  const effects = [];
  const pendingEffects = [];
  let cursor = 0;
  let dirty = false;
  let currentAppActive = true;
  let latest = null;
  const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
  const reactStub = {
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], v => {
        const next = typeof v === 'function' ? v(slots[i]) : v;
        if (!Object.is(next, slots[i])) { slots[i] = next; dirty = true; }
      }];
    },
    useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
    useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
    useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
    useEffect(eff, d) {
      const i = cursor++;
      if (changed(slots[i]?.deps, d)) {
        pendingEffects.push(() => {
          slots[i]?.cleanup?.();
          const cleanup = eff();
          slots[i] = { cleanup, deps: d };
          effects[i] = slots[i];
        });
      }
    },
  };
  const sentTexts = [];
  const androidSvcMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(serviceSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: androidSvcMod,
    exports: androidSvcMod.exports,
    __DEV__: false,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (url, init = {}) => {
      const parsed = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      if (parsed.pathname === '/api/status') {
        return { status: 200, json: async () => ({ ok: true, live_state: 'idle', emotion: 'neutral' }) };
      }
      if (parsed.pathname === '/api/chat' || parsed.pathname === '/api/v1/instruction') {
        if (body?.text) sentTexts.push(body.text);
        if (body?.instruction) sentTexts.push(body.instruction);
        return { status: 200, json: async () => ({ ok: true, reply: '好的' }) };
      }
      if (parsed.pathname === '/api/transcript') {
        return { status: 200, json: async () => ({ ok: true, events: [] }) };
      }
      return { status: 404, json: async () => ({ ok: false }) };
    },
    require(name) {
      if (name === 'react-native') return { Platform: { OS: 'android' } };
      if (name === './brainstemGrpc') {
        return {
          isNativeVoiceInputAvailable: async () => true,
          recognizeNativeVoiceOnce: () => new Promise(resolve => { resolveNativeRecognition = resolve; }),
          speakNativeVoiceText: async () => false,
          stopNativeVoiceSpeech: () => { abortedCount += 1; },
        };
      }
      if (name === './brainstemWebDevBridge') return { resolveWebDevBridgeOrigin: () => 'http://127.0.0.1:8121' };
      if (name === './lingtuReadOnly') return { validateLingtuOrigin: v => new URL(String(v)).origin };
      throw new Error(`Unexpected dep: ${name}`);
    },
  });
  const androidHookMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: androidHookMod,
    exports: androidHookMod.exports,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === '../../services/lingtuVoiceChat') return androidSvcMod.exports;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });
  const renderAndroid = () => {
    let passes = 0;
    do {
      assert.ok(++passes < 20);
      cursor = 0;
      dirty = false;
      latest = androidHookMod.exports.useRobotVoiceChat({
        appActive: currentAppActive,
        connected: true,
        endpoint: 'http://192.168.66.64:8770',
        allowLocalHttp: true,
        volumePercent: 65,
        voiceReplyEnabled: false,
        onToggleVoiceReply: () => {},
      });
      while (pendingEffects.length) pendingEffects.shift()();
    } while (dirty);
  };
  renderAndroid();
  await new Promise(r => setImmediate(r));
  renderAndroid();
  assert.equal(latest.speechSupported, true);
  latest.onToggleListening();
  renderAndroid();
  assert.equal(latest.listening, true);
  // System speech activity pauses app -> appActive becomes false; native speech MUST remain active!
  currentAppActive = false;
  renderAndroid();
  assert.equal(latest.listening, true, 'Android native speech must survive AppState blur from system speech dialog');
  // Ordinary release (cancelled=false) in Android native mode keeps system speech dialog alive!
  latest.onFinishHoldVoice(false);
  renderAndroid();
  assert.equal(latest.listening, true, 'ordinary hold release must keep native speech dialog alive');
  // System speech activity returns transcript & app resumes.
  currentAppActive = true;
  resolveNativeRecognition('站起来');
  await new Promise(r => setImmediate(r));
  renderAndroid();
  await new Promise(r => setImmediate(r));
  renderAndroid();
  assert.ok(
    sentTexts.includes('站起来') || latest.messages.some(m => m.text === '站起来'),
    'transcript returned after Android system speech dialog blur must dispatch instead of being dropped',
  );

  // Explicit slide-up cancel (cancelled=true) in Android native mode MUST invalidate capture so late onFinal is NOT submitted!
  sentTexts.length = 0;
  latest.onStartHoldVoice();
  renderAndroid();
  assert.equal(latest.listening, true);
  latest.onFinishHoldVoice(true);
  renderAndroid();
  assert.equal(latest.listening, false, 'slide-up cancel must cancel native voice capture immediately');
  resolveNativeRecognition('误触取消语音');
  await new Promise(r => setImmediate(r));
  renderAndroid();
  await new Promise(r => setImmediate(r));
  renderAndroid();
  assert.equal(
    sentTexts.includes('误触取消语音'),
    false,
    'cancelled native speech capture must never submit late transcript',
  );
  assert.ok(abortedCount >= 1);
  for (const eff of effects) eff?.cleanup?.();
});

test('onBrakeMove ignores late /api/stop replies after switching to another robot endpoint', async () => {
  assert.match(hookSource, /const brakeRequestSeqRef = useRef\(0\);/);
  assert.match(hookSource, /brakeRequestSeqRef\.current \+= 1;\s*setHardwareBusy\(false\);/);
  assert.match(
    hookSource,
    /const brakeSeq = \+\+brakeRequestSeqRef\.current;[\s\S]*?const isBrakeCurrent = \(\) => \([\s\S]*?brakeRequestSeqRef\.current === brakeSeq[\s\S]*?activeOriginRef\.current === targetOrigin[\s\S]*?\);[\s\S]*?\.then\(res => \{\s*if \(!isBrakeCurrent\(\)\) return;/,
    'late brake replies from robot A must be dropped after switching to robot B',
  );
  // P2-R2-08: historical cancelled/failed/interrupted turns must NOT freeze lastSpokenSeqRef.
  assert.match(
    hookSource,
    /const hasInFlightTurn = snapshot\.turns\.some\(\s*t => t\.state === 'queued' \|\| t\.state === 'running',?\s*\);/,
    'only genuinely active turns (queued/running) may hold back lastSpokenSeqRef watermark',
  );
});

test('R3-P2-06: late Robot A conversation snapshot (seq=200) after switching to Robot B cannot pollute Robot B speech watermark', async () => {
  const spoken = [];
  let resolveRobotARead = null;
  let currentEndpoint = 'http://192.168.50.10:5050';
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = init.method ?? 'GET';
    if (parsed.pathname === '/api/v1/voice/conversations' && method === 'POST') {
      return { status: 200, json: async () => ({ conversation_id: parsed.origin.includes('.10') ? 'conv-a' : 'conv-b' }) };
    }
    if (parsed.pathname === '/api/v1/voice/conversations/conv-a' && method === 'GET') {
      if (!resolveRobotARead) {
        // Initial read on Robot A
        resolveRobotARead = 'initial-done';
        return { status: 200, json: async () => ({ messages: [], turns: [], approvals: [] }) };
      }
      // Second read (triggered by submitMessage on Robot A) is held until after switching to Robot B!
      return new Promise(resolve => { resolveRobotARead = resolve; });
    }
    if (parsed.pathname === '/api/v1/voice/conversations/conv-a/messages' && method === 'POST') {
      return { status: 200, json: async () => ({ turn_id: 't-a1', state: 'completed' }) };
    }
    if (parsed.pathname === '/api/v1/voice/conversations/conv-b' && method === 'GET') {
      if (robotBHasReply) {
        return {
          status: 200,
          json: async () => ({
            messages: [{ id: 'b-msg-1', seq: 1, role: 'assistant', text: '机器人B回复', turn_id: 't-b1' }],
            turns: [{ turn_id: 't-b1', state: 'completed' }],
            approvals: [],
          }),
        };
      }
      return { status: 200, json: async () => ({ messages: [], turns: [], approvals: [] }) };
    }
    if (parsed.pathname === '/api/v1/voice/conversations/conv-b/messages' && method === 'POST') {
      robotBHasReply = true;
      return { status: 200, json: async () => ({ turn_id: 't-b1', state: 'completed' }) };
    }
    return { status: 404, json: async () => ({ ok: false }) };
  };
  let robotBHasReply = false;

  const states = [], refs = [], memos = [], callbacks = [], effects = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++; const prev = effects[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        prev?.cleanup?.();
        const cleanup = fn();
        effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
  };
  const compiledVoiceHook = ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const vMod = { exports: {} };
  vm.runInNewContext(compiledVoiceHook, {
    module: vMod, exports: vMod.exports, URL, Date, Math, Set, Map, Promise, AbortController,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {},
    fetch: fetchImpl,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react-native') return { Platform: { OS: 'web' } };
      if (name === './controlPreferences') return {
        speakRobotVoiceReply: text => { spoken.push(text); },
        stopRobotVoiceReply: () => {},
        startLocalSpeechRecognition: () => null,
        isLocalSpeechRecognitionSupported: () => false,
      };
      if (name === '../../services/brainstemGrpc') return {
        isNativeVoiceRecognitionAvailable: () => false,
        startNativeVoiceRecognition: async () => '',
        cancelNativeVoiceRecognition: async () => {},
      };
      if (name === '../../services/lingtuVoiceChat') return {
        ...voiceService,
        speakRobotVoiceReply: text => { spoken.push(text); },
        stopRobotVoiceReply: () => {},
        probeLingtuVoiceService: async ({ origin }) => ({
          mode: 'conversation',
          serviceOrigin: origin,
          defaultModel: 'default',
          initialStatus: null,
        }),
        createLingtuVoiceConversation: async (target) => {
          const r = await fetchImpl(`${target.origin}/api/v1/voice/conversations`, { method: 'POST' });
          return (await r.json()).conversation_id;
        },
        readLingtuVoiceConversation: async (target, convId) => {
          const r = await fetchImpl(`${target.origin}/api/v1/voice/conversations/${convId}`, { method: 'GET' });
          const j = await r.json();
          return {
            messages: (j.messages ?? []).map(m => ({ id: m.id, seq: m.seq, role: m.role, text: m.text, turnId: m.turn_id })),
            turns: (j.turns ?? []).map(t => ({ turnId: t.turn_id, state: t.state })),
            approvals: j.approvals ?? [],
          };
        },
        sendLingtuVoiceMessage: async (target, payload) => {
          const r = await fetchImpl(`${target.origin}/api/v1/voice/conversations/${payload.conversationId}/messages`, { method: 'POST' });
          const j = await r.json();
          return { kind: 'conversation', turnId: j.turn_id, state: j.state };
        },
      };
      throw new Error(`Unexpected useRobotVoiceChat dep: ${name}`);
    },
  });

  const renderVoice = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return vMod.exports.useRobotVoiceChat({
      appActive: true,
      connected: true,
      endpoint: currentEndpoint,
      allowLocalHttp: true,
      volumePercent: 70,
      voiceReplyEnabled: true,
      onToggleVoiceReply: () => {},
    });
  };
  let vc = renderVoice();
  vc.setOpen(true);
  vc = renderVoice();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  vc = renderVoice();
  assert.equal(vc.phase, 'ready');

  // Submit a message on Robot A -> hangs awaiting Robot A's readLingtuVoiceConversation.
  vc.onSubmit('你好A');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(typeof resolveRobotARead, 'function');

  // Switch to Robot B!
  currentEndpoint = 'http://192.168.50.20:5050';
  vc = renderVoice();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  vc = renderVoice();
  assert.equal(vc.phase, 'ready');

  // Now Robot A's late read resolves with seq=200!
  resolveRobotARead({
    status: 200,
    json: async () => ({
      messages: [{ id: 'a-late', seq: 200, role: 'assistant', text: '旧机器人A回复', turn_id: 't-a1' }],
      turns: [{ turn_id: 't-a1', state: 'completed' }],
      approvals: [],
    }),
  });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  vc = renderVoice();
  assert.equal(spoken.includes('旧机器人A回复'), false, 'R3-P2-06: late Robot A reply must never be spoken on Robot B');

  // Now submit a message on Robot B -> receives seq=1 reply; MUST STILL BE SPOKEN (watermark not poisoned by seq=200)!
  vc.onSubmit('你好B');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  vc = renderVoice();
  assert.ok(spoken.includes('机器人B回复'), 'R3-P2-06: Robot B seq=1 reply must still speak without being blocked by Robot A seq=200');
  for (const eff of effects) eff?.cleanup?.();
});

test('R4-P2-03: onResetConversation clears conversationId synchronously and blocks messages during new-conversation creation, and same-origin deviceSessionKey swap isolates speech watermark', async () => {
  const states = [], refs = [], memos = [], callbacks = [], effects = [];
  let sIdx = 0, rIdx = 0, mIdx = 0, cIdx = 0, eIdx = 0;
  const reactStub = {
    useState(init) {
      const i = sIdx++;
      if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
      return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
    },
    useRef(init) { const i = rIdx++; if (!(i in refs)) refs[i] = { current: init }; return refs[i]; },
    useMemo(factory, deps) {
      const i = mIdx++; const prev = memos[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) memos[i] = { deps, value: factory() };
      return memos[i].value;
    },
    useCallback(fn, deps) {
      const i = cIdx++; const prev = callbacks[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) callbacks[i] = { deps, value: fn };
      return callbacks[i].value;
    },
    useEffect(fn, deps) {
      const i = eIdx++;
      const prev = effects[i];
      const changed = !prev || !deps || deps.length !== prev.deps?.length || deps.some((d, k) => !Object.is(d, prev.deps[k]));
      if (changed) { prev?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; }
    },
  };
  const spoken = [];
  const postedPaths = [];
  let createCount = 0;
  let resolveResetCreate = null;
  let resolveDevARead = null;
  let deviceKey = 'robot-a';

  const fetchImpl = async (url, init) => {
    const u = String(url);
    const m = init?.method ?? 'GET';
    if (m === 'POST' && u.includes('/messages')) postedPaths.push(new URL(u).pathname);
    if (u.endsWith('/api/v1/voice/conversations') && m === 'POST') {
      createCount += 1;
      if (createCount === 1) return { status: 200, json: async () => ({ conversation_id: 'conv-a' }) };
      if (createCount === 2) return await new Promise(resolve => { resolveResetCreate = resolve; });
      return { status: 200, json: async () => ({ conversation_id: 'conv-b' }) };
    }
    if (u.includes('/conversations/conv-a/messages') && m === 'POST') {
      return { status: 200, json: async () => ({ turn_id: 't1', state: 'completed' }) };
    }
    if (u.endsWith('/conversations/conv-a') && m === 'GET') {
      if (postedPaths.length > 0 && !resolveDevARead) {
        return await new Promise(resolve => { resolveDevARead = resolve; });
      }
      return { status: 200, json: async () => ({ messages: [], turns: [], approvals: [] }) };
    }
    if (u.includes('/conversations/conv-b/messages') && m === 'POST') {
      return { status: 200, json: async () => ({ turn_id: 'tb', state: 'completed' }) };
    }
    if (u.endsWith('/conversations/conv-b') && m === 'GET') {
      return {
        status: 200,
        json: async () => ({
          messages: postedPaths.some(p => p.includes('conv-b'))
            ? [{ id: 'b-1', seq: 1, role: 'assistant', text: '同IP设备B回复', turn_id: 'tb' }]
            : [],
          turns: [], approvals: [],
        }),
      };
    }
    return { status: 404, json: async () => ({}) };
  };
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
  const hookMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(hookSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: hookMod, exports: hookMod.exports, URL, Date, Math, Set, Map, Promise, Object, Array, JSON, Error,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 1, clearInterval: () => {}, AbortController,
    fetch: fetchImpl,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === 'react-native') return { Platform: { OS: 'web' } };
      if (name === './controlPreferences') return {
        speakRobotVoiceReply: text => spoken.push(text),
        stopRobotVoiceReply: () => {},
        startLocalSpeechRecognition: () => null,
        isLocalSpeechRecognitionSupported: () => false,
      };
      if (name === '../../services/brainstemGrpc') return {
        isNativeVoiceRecognitionAvailable: () => false,
        startNativeVoiceRecognition: async () => '',
        cancelNativeVoiceRecognition: async () => {},
      };
      if (name === '../../services/lingtuVoiceChat') return {
        ...voiceService,
        speakRobotVoiceReply: text => spoken.push(text),
        stopRobotVoiceReply: () => {},
        probeLingtuVoiceService: async ({ origin }) => ({
          mode: 'conversation',
          serviceOrigin: origin,
          defaultModel: 'default',
          initialStatus: null,
        }),
        createLingtuVoiceConversation: async target => {
          const r = await fetchImpl(`${target.origin}/api/v1/voice/conversations`, { method: 'POST' });
          return (await r.json()).conversation_id;
        },
        readLingtuVoiceConversation: async (target, convId) => {
          const r = await fetchImpl(`${target.origin}/api/v1/voice/conversations/${convId}`, { method: 'GET' });
          const j = await r.json();
          return {
            messages: (j.messages ?? []).map(m => ({ id: m.id, seq: m.seq, role: m.role, text: m.text, turnId: m.turn_id })),
            turns: (j.turns ?? []).map(t => ({ turnId: t.turn_id, state: t.state })),
            approvals: j.approvals ?? [],
          };
        },
        sendLingtuVoiceMessage: async (target, payload) => {
          const r = await fetchImpl(`${target.origin}/api/v1/voice/conversations/${payload.conversationId}/messages`, { method: 'POST' });
          const j = await r.json();
          return { kind: 'conversation', turnId: j.turn_id, state: j.state };
        },
      };
      throw new Error(`Unexpected hook dep: ${name}`);
    },
  });

  const renderVoice = () => {
    sIdx = 0; rIdx = 0; mIdx = 0; cIdx = 0; eIdx = 0;
    return hookMod.exports.useRobotVoiceChat({
      appActive: true, connected: true,
      endpoint: 'http://192.168.50.1:5050',
      deviceSessionKey: deviceKey,
      allowLocalHttp: true, volumePercent: 70, voiceReplyEnabled: true,
      onToggleVoiceReply: () => {},
    });
  };

  let vc = renderVoice();
  vc.setOpen(true);
  vc = renderVoice();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  vc = renderVoice();
  assert.equal(vc.phase, 'ready');

  // 1. Trigger reset -> createLingtuVoiceConversation #2 is pending!
  vc.onResetConversation();
  vc = renderVoice();
  assert.equal(vc.phase, 'connecting', 'R4-P2-03: reset must enter connecting phase immediately');
  // Attempt submitting a message while new conversation is still being created!
  vc.onSubmit('OLD-after-reset');
  await new Promise(r => setImmediate(r));
  assert.deepEqual(postedPaths, [], 'R4-P2-03: submit during conversation reset must NEVER POST to conv-a');

  // Resolve reset cleanly, then switch deviceSessionKey on SAME hotspot origin!
  resolveResetCreate({ ok: true, status: 200, json: async () => ({ conversation_id: 'conv-a' }) });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  vc = renderVoice();
  // R5-P2-01: Unsent draft typed for Robot A MUST clear when switching deviceSessionKey on same origin!
  vc.setDraft('draft-only-for-A');
  vc = renderVoice();
  assert.equal(vc.draft, 'draft-only-for-A');
  vc.onSubmit('A-msg');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(typeof resolveDevARead, 'function');
  vc.setDraft('unsent-draft-for-A');
  vc = renderVoice();
  assert.equal(vc.draft, 'unsent-draft-for-A');

  // Same origin http://192.168.50.1:5050, switch deviceSessionKey robot-a -> robot-b!
  // R6-P1-06: Retain Robot A's onSubmit & onSendBroadcast BEFORE switching to Robot B.
  const staleSubmitFromA = vc.onSubmit;
  const staleBroadcastFromA = vc.onSendBroadcast;
  const postsBeforeSwap = postedPaths.length;
  deviceKey = 'robot-b';
  vc = renderVoice();
  // On Robot B's VERY FIRST commit (before async effects settle), draft MUST already be '' (zero bleed frame)!
  assert.equal(vc.draft, '', 'R6-P1-06: Robot B first commit must already expose empty draft with zero bleed frame');
  assert.notEqual(vc.onSubmit, staleSubmitFromA, 'R6-P1-06: Robot B first commit must not reuse Robot A submit callback');
  // Calling retained Robot A submit/broadcast callbacks after switching to Robot B must emit ZERO POSTs!
  staleSubmitFromA();
  staleBroadcastFromA();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.equal(postedPaths.length, postsBeforeSwap, 'R6-P1-06: retained Robot A submit/broadcast callback must NEVER POST to Robot B');
  vc = renderVoice();
  assert.equal(vc.phase, 'ready');
  assert.equal(vc.draft, '', 'R5-P2-01: unsent Robot A draft must be cleared when switching to Robot B on same origin');

  // Late robot-a reply seq=200 resolves after deviceSessionKey changed!
  resolveDevARead({
    ok: true, status: 200,
    json: async () => ({ messages: [{ id: 'a-late', seq: 200, role: 'assistant', text: '旧设备A迟到', turn_id: 't1' }], turns: [], approvals: [] }),
  });
  await new Promise(r => setImmediate(r));
  assert.equal(spoken.includes('旧设备A迟到'), false, 'R4-P2-03: same-origin deviceSessionKey swap must block late robot-a reply');

  vc.onSubmit('B-msg');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  assert.ok(spoken.includes('同IP设备B回复'), 'R4-P2-03: same-origin robot-b seq=1 reply must speak normally');
  for (const eff of effects) eff?.cleanup?.();
});

test('R7-P1-06 / R7-P1-07: onStartHoldVoice is bound to creation-time device scope and Robot B first commit exposes zero Robot A bleed in drafts/messages/memory/reminders', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const hookSource = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');

  let captureStartCount = 0;
  let lastCaptureHandlers = null;
  let captureCancelCount = 0;
  let deviceKey = 'robot-a';
  const slots = [];
  const effects = [];
  const pendingEffects = [];
  let cursor = 0;
  const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
  const reactStub = {
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], v => {
        slots[i] = typeof v === 'function' ? v(slots[i]) : v;
      }];
    },
    useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
    useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
    useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
    useEffect(eff, d) {
      const i = cursor++;
      if (changed(slots[i]?.deps, d)) {
        pendingEffects.push(() => {
          slots[i]?.cleanup?.();
          slots[i] = { cleanup: eff(), deps: d };
          effects[i] = slots[i];
        });
      }
    },
  };

  const mockSvc = {
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: { liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 70, role: 'r', roleName: 'r', voice: 'v', voiceName: 'v', soundConfig: {} },
    DEFAULT_XIAOSUAN_ROLES: [],
    DEFAULT_XIAOSUAN_VOICES: [],
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, environment: 0, session: 0 },
    DEFAULT_LEGACY_CAPABILITIES: {
      profile: 'companion', profileName: '陪伴',
      modules: { chat: true, memory: true, info_reminders: true, robot_control: true, action_rail: true },
      memoryAcl: { writeRooms: ['user_long_term', 'environment', 'session'] },
    },
    resolveRobotVoiceOrigin: ({ endpoint }) => endpoint ?? null,
    detectSpeechInputMode: async () => 'web',
    startSpeechInputCapture: (handlers) => {
      captureStartCount += 1;
      lastCaptureHandlers = handlers;
      return { stop: () => {}, cancel: () => { captureCancelCount += 1; } };
    },
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    probeLingtuVoiceService: async () => ({ mode: 'conversation', origin: 'http://192.168.50.1:5050', defaultModel: 'm', models: [] }),
    createLingtuVoiceConversation: async () => 'conv-1',
    readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    sendLingtuVoiceMessage: async () => ({ turnId: 't1' }),
    cancelLingtuVoiceTurn: async () => {},
    decideLingtuVoiceApproval: async () => {},
    fetchXiaosuanStatus: async () => ({ liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 70, role: 'r', roleName: 'r', voice: 'v', voiceName: 'v', soundConfig: {} }),
    fetchXiaosuanTranscript: async () => ({ events: [], statusPatch: null }),
    fetchXiaosuanCapabilities: async () => null,
    fetchXiaosuanRoles: async () => [],
    fetchXiaosuanVoices: async () => [],
    sendXiaosuanChat: async () => ({ reply: 'ok' }),
    wakeXiaosuanDog: async () => ({ message: 'ok' }),
    stopXiaosuanVoice: async () => ({ message: 'ok' }),
    brakeXiaosuanMove: async () => ({ message: 'ok' }),
    estopXiaosuanVoice: async () => ({ message: 'ok' }),
    toggleXiaosuanQuietMode: async () => ({ quietMode: false, message: 'ok' }),
    setXiaosuanVolume: async () => ({ volume: 70, message: 'ok' }),
    fetchXiaosuanSoundConfig: async () => ({}),
    updateXiaosuanSoundConfig: async () => ({}),
    previewXiaosuanEarcon: async () => {},
    selectXiaosuanRole: async () => ({ role: 'r', roleName: 'r' }),
    selectXiaosuanVoice: async () => ({ voice: 'v', voiceName: 'v' }),
    setXiaosuanDutyProfile: async () => null,
    setXiaosuanCapabilityEnabled: async () => null,
    resetXiaosuanCapabilities: async () => null,
    fetchVoiceMemories: async () => ({ items: [], summary: '', roomCounts: { user_long_term: 0, environment: 0, session: 0 }, workingTurnCount: 0 }),
    addVoiceMemory: async () => ({}),
    updateVoiceMemory: async () => ({}),
    deleteVoiceMemory: async () => {},
    clearVoiceMemorySession: async () => {},
    fetchVoiceReminders: async () => [],
    addVoiceReminder: async () => ({}),
    snoozeVoiceReminder: async () => ({}),
    deleteVoiceReminder: async () => {},
    sendXiaosuanBroadcast: async () => ({ message: 'ok' }),
    runXiaosuanBriefing: async () => ({ message: 'ok' }),
    startXiaosuanTimer: async () => null,
    pauseXiaosuanTimer: async () => null,
    resumeXiaosuanTimer: async () => null,
    cancelXiaosuanTimer: async () => null,
  };

  const hookMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(hookSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: hookMod,
    exports: hookMod.exports,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    require(name) {
      if (name === 'react') return reactStub;
      if (name === '../../services/lingtuVoiceChat') return mockSvc;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const renderOnly = () => {
    cursor = 0;
    return hookMod.exports.useRobotVoiceChat({
      appActive: true,
      connected: true,
      endpoint: 'http://192.168.50.1:5050',
      deviceSessionKey: deviceKey,
      allowLocalHttp: true,
      volumePercent: 70,
      voiceReplyEnabled: false,
      onToggleVoiceReply: () => {},
    });
  };
  const flushEffects = () => {
    while (pendingEffects.length) pendingEffects.shift()();
  };

  // Mount Robot A and let speechMode detect 'web'
  let vc = renderOnly();
  flushEffects();
  await new Promise(r => setImmediate(r));
  vc = renderOnly();
  flushEffects();
  assert.equal(vc.speechSupported, true);

  // Populate Robot A drafts & start live speech capture on Robot A
  vc.setDraft('secret-chat-A');
  vc.setMemoryDraft('secret-memory-A');
  vc.setReminderContentDraft('secret-reminder-A');
  vc.setEditingMemoryText('secret-edit-A');
  vc = renderOnly();
  assert.equal(vc.draft, 'secret-chat-A');
  assert.equal(vc.memoryDraft, 'secret-memory-A');
  assert.equal(vc.reminderContentDraft, 'secret-reminder-A');
  assert.equal(vc.editingMemoryText, 'secret-edit-A');

  const staleHoldVoiceFromA = vc.onStartHoldVoice;
  const staleSetMemoryDraftFromA = vc.setMemoryDraft;
  const staleSetReminderDraftFromA = vc.setReminderContentDraft;

  // Switch to Robot B and inspect VERY FIRST render commit BEFORE effects flush!
  deviceKey = 'robot-b';
  const firstFrameB = renderOnly();
  assert.equal(firstFrameB.draft, '', 'R7-P1-07: Robot B first commit draft must be empty');
  assert.equal(firstFrameB.memoryDraft, '', 'R7-P1-07: Robot B first commit memoryDraft must be empty (zero bleed)');
  assert.equal(firstFrameB.reminderContentDraft, '', 'R7-P1-07: Robot B first commit reminderContentDraft must be empty (zero bleed)');
  assert.equal(firstFrameB.editingMemoryText, '', 'R7-P1-07: Robot B first commit editingMemoryText must be empty (zero bleed)');
  assert.equal(firstFrameB.messages.length, 0, 'R7-P1-07: Robot B first commit messages must be empty');
  assert.equal(firstFrameB.reminders.length, 0, 'R7-P1-07: Robot B first commit reminders must be empty');
  assert.equal(firstFrameB.errorText, null, 'R7-P1-07: Robot B first commit errorText must be null');
  assert.notEqual(firstFrameB.onStartHoldVoice, staleHoldVoiceFromA, 'R7-P1-06: onStartHoldVoice must rebind on activeDraftScopeKey change');

  // Calling retained Robot A closures AFTER switching to Robot B must have ZERO effect on Robot B!
  staleHoldVoiceFromA();
  staleSetMemoryDraftFromA('injected-memory-from-A');
  staleSetReminderDraftFromA('injected-reminder-from-A');
  assert.equal(captureStartCount, 0, 'R7-P1-06: retained Robot A onStartHoldVoice must NOT start speech capture on Robot B');
  flushEffects();
  vc = renderOnly();
  assert.equal(vc.memoryDraft, '', 'R7-P1-07: stale Robot A setMemoryDraft must NOT mutate Robot B');
  assert.equal(vc.reminderContentDraft, '', 'R7-P1-07: stale Robot A setReminderContentDraft must NOT mutate Robot B');

  // Also test active speech capture started on Robot B, then switching to Robot C -> late onInterim/onError/onEnd from B ignored!
  vc.onStartHoldVoice();
  assert.equal(captureStartCount, 1);
  assert.ok(lastCaptureHandlers);
  deviceKey = 'robot-c';
  vc = renderOnly();
  flushEffects();
  lastCaptureHandlers.onInterim('bleed-from-B');
  lastCaptureHandlers.onError('error-from-B');
  lastCaptureHandlers.onEnd();
  vc = renderOnly();
  assert.equal(vc.draft, '', 'R7-P1-06: late onInterim from previous scope must NOT leak into Robot C');
  assert.equal(vc.errorText, null, 'R7-P1-06: late onError from previous scope must NOT leak into Robot C');
  assert.ok(captureCancelCount >= 1);

  for (const eff of effects) eff?.cleanup?.();
});

test('R8-P1-05..09 / R8-P2-02: voice chat scopeGen isolation blocks rollback cross-contamination, stale edit closure, first-render bleed, stale approval POST, ABA/post-unmount capture, and preserves Web normal release onFinal', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');

  let deviceKey = 'robot-a';
  let captureStartCount = 0;
  let lastCaptureHandlers = null;
  let captureStoppedCount = 0;
  let captureCancelledCount = 0;
  let rejectRobotADelete = null;
  const updatedMemoryPayloads = [];
  const approvalCalls = [];
  const sentMessages = [];
  let robotAMemories = [
    { id: 'mem-a1', text: 'A记忆1', room: 'user_long_term', pinned: false, updatedAt: '2026-12-14T00:00:00Z' },
  ];
  let robotBMemories = [
    { id: 'mem-b1', text: 'B记忆一', room: 'user_long_term', pinned: false, updatedAt: '2026-12-14T00:00:01Z' },
    { id: 'mem-b2', text: 'B记忆二', room: 'customer_knowledge', pinned: true, updatedAt: '2026-12-14T00:00:02Z' },
  ];
  let probeMode = 'xiaosuan';

  const slots = [];
  const effects = [];
  const pendingEffects = [];
  let cursor = 0;
  const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
  const reactStub = {
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], v => {
        slots[i] = typeof v === 'function' ? v(slots[i]) : v;
      }];
    },
    useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
    useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
    useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
    useEffect(eff, d) {
      const i = cursor++;
      if (changed(slots[i]?.deps, d)) {
        pendingEffects.push(() => {
          slots[i]?.cleanup?.();
          slots[i] = { cleanup: eff(), deps: d };
          effects[i] = slots[i];
        });
      }
    },
  };

  const mockSvc = {
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: {
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: null,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    },
    DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
    DEFAULT_LEGACY_CAPABILITIES: {
      profile: 'companion', profileName: '陪伴', profiles: [],
      modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
      hardware: { camera: true, navigation: true, brainstem: true },
      moduleList: [],
      memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
      overrides: {}, hasOverrides: false,
    },
    formatTimerCountdown: () => '00:00',
    formatXiaosuanEmotionLabel: () => '开心',
    formatXiaosuanLiveStateLabel: s => s,
    formatXiaosuanRoleShortName: s => s,
    formatXiaosuanVoiceShortName: s => s,
    resolveRobotVoiceOrigin: ({ endpoint }) => endpoint ?? null,
    detectSpeechInputMode: async () => 'web',
    startSpeechInputCapture: (handlers) => {
      captureStartCount += 1;
      lastCaptureHandlers = handlers;
      return {
        stop: () => { captureStoppedCount += 1; },
        cancel: () => { captureCancelledCount += 1; },
      };
    },
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    probeLingtuVoiceService: async ({ origin }) => (
      probeMode === 'conversation'
        ? { mode: 'conversation', serviceOrigin: origin, defaultModel: 'default', initialStatus: null }
        : {
          mode: 'xiaosuan',
          serviceOrigin: origin,
          defaultModel: null,
          initialStatus: {
            ok: true, liveState: 'speaking', emotion: 'happy', activeMove: null, quietMode: true, volume: 88,
            role: 'butler', roleName: '管家', voice: 'warm', voiceName: '暖声',
            soundConfig: { safetyAlerts: true, voiceCues: true, motionNavMode: 'voice', obstacleChimes: true, thinkingCues: true },
            pendingReminders: 3, activeTimer: null, profile: 'host', profileName: '接待', capabilities: null,
          },
        }
    ),
    createLingtuVoiceConversation: async () => (deviceKey === 'robot-a' ? 'conv-a' : 'conv-b'),
    readLingtuVoiceConversation: async (_t, convId) => ({
      conversationId: convId,
      messages: [],
      turns: [],
      approvals: convId === 'conv-a'
        ? [{ approvalId: 'appr-a', turnId: 't1', toolName: 'walk', actionLabel: '移动', summaryText: '前进', state: 'pending' }]
        : [],
    }),
    sendLingtuVoiceMessage: async (_t, payload) => {
      sentMessages.push({ deviceKey, text: payload.text });
      return { kind: 'instruction', replyText: '收到', boardSpoke: true };
    },
    cancelLingtuVoiceTurn: async () => {},
    decideLingtuVoiceApproval: async (_t, convId, approvalId, approved) => {
      approvalCalls.push({ deviceKey, convId, approvalId, approved });
    },
    fetchXiaosuanStatus: async () => mockSvc.DEFAULT_XIAOSUAN_STATUS,
    readXiaosuanVoiceTranscript: async () => ({ conversationId: '', messages: [], turns: [], approvals: [] }),
    readXiaosuanCapabilities: async () => mockSvc.DEFAULT_LEGACY_CAPABILITIES,
    fetchXiaosuanPersona: async () => ({ roleId: 'butler', roleName: '管家', voiceId: 'warm', voiceName: '暖声', roles: [], voices: [] }),
    wakeXiaosuanVoice: async () => ({ status: mockSvc.DEFAULT_XIAOSUAN_STATUS, message: 'ok' }),
    stopXiaosuanVoice: async () => ({ message: 'ok' }),
    triggerLingtuMotionStop: async () => true,
    triggerXiaosuanEstop: async () => ({}),
    setXiaosuanQuietMode: async () => ({ enabled: false, volume: 70, message: 'ok' }),
    setXiaosuanVolume: async () => ({ volume: 70, message: 'ok' }),
    fetchXiaosuanSoundConfig: async () => mockSvc.DEFAULT_XIAOSUAN_SOUND_CONFIG,
    updateXiaosuanSoundConfig: async () => ({ config: mockSvc.DEFAULT_XIAOSUAN_SOUND_CONFIG, message: 'ok' }),
    playXiaosuanEarcon: async () => ({ ok: true, message: 'ok' }),
    updateXiaosuanPersona: async () => ({ ok: true, roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: 'ok' }),
    updateXiaosuanCapabilities: async () => ({ capabilities: mockSvc.DEFAULT_LEGACY_CAPABILITIES, message: 'ok' }),
    fetchVoiceMemories: async () => {
      const items = deviceKey === 'robot-a' ? robotAMemories : robotBMemories;
      return { memories: items, rollingSummary: '', roomCounts: { user_long_term: items.length, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 }, workingTurnCount: 0 };
    },
    addVoiceMemory: async () => ({ ok: true, message: 'ok' }),
    updateVoiceMemory: async (_t, payload) => {
      updatedMemoryPayloads.push({ deviceKey, ...payload });
      return { ok: true, message: '已更新' };
    },
    deleteVoiceMemory: async (_t, id) => {
      if (id === 'mem-a1') {
        return await new Promise((_res, rej) => { rejectRobotADelete = () => rej(new Error('network_fail')); });
      }
      return { ok: true, message: '已删除' };
    },
    clearVoiceSessionMemory: async () => ({ ok: true, message: 'ok' }),
    fetchVoiceReminders: async () => [],
    addVoiceReminder: async () => ({ ok: true, message: 'ok' }),
    snoozeVoiceReminder: async () => ({ ok: true, message: 'ok' }),
    deleteVoiceReminder: async () => ({ ok: true, message: 'ok' }),
    sendBroadcast: async () => ({ ok: true, message: 'ok' }),
    runBriefing: async () => ({ ok: true, message: 'ok' }),
    getTimers: async () => null,
    startTimer: async () => ({ timer: null, message: 'ok' }),
    pauseTimer: async () => ({ timer: null, message: 'ok' }),
    resumeTimer: async () => ({ timer: null, message: 'ok' }),
    cancelTimer: async () => ({ message: 'ok' }),
  };

  const hookMod = { exports: {} };
  vm.runInNewContext(ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    module: hookMod,
    exports: hookMod.exports,
    AbortController,
    Date,
    Math,
    Set,
    Map,
    Promise,
    JSON,
    Object,
    Array,
    Error,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    require(name) {
      if (name === 'react') return reactStub;
      if (name === '../../services/lingtuVoiceChat') return mockSvc;
      throw new Error(`Unexpected dep: ${name}`);
    },
  });

  const renderOnly = () => {
    cursor = 0;
    return hookMod.exports.useRobotVoiceChat({
      appActive: true,
      connected: true,
      endpoint: 'http://192.168.50.1:5050',
      deviceSessionKey: deviceKey,
      allowLocalHttp: true,
      volumePercent: 70,
      voiceReplyEnabled: false,
      onToggleVoiceReply: () => {},
    });
  };
  const flushEffects = () => {
    while (pendingEffects.length) pendingEffects.shift()();
  };
  const settle = async () => {
    for (let i = 0; i < 8; i += 1) {
      flushEffects();
      await new Promise(r => setImmediate(r));
    }
  };

  // --- Phase 1: Robot A in conversation mode with pending approval -> R8-P1-07 (phase='awaiting') + R8-P1-08 ---
  probeMode = 'conversation';
  let vc = renderOnly();
  flushEffects();
  vc.setOpen(true);
  vc = renderOnly();
  await settle();
  vc = renderOnly();
  assert.equal(vc.phase, 'awaiting', 'Robot A should have pending approval');
  assert.equal(vc.pendingApprovals.length, 1);

  // Also mutate Robot A's room draft, pin toggle, reminder time/repeat drafts, and filter!
  vc.setMemoryRoomDraft('customer_knowledge');
  vc.onToggleMemoryPinOnAdd();
  vc.setReminderTimeDraft('明天上午');
  vc.setReminderRepeatDraft('daily');
  vc.setMemoryFilter('customer_knowledge');
  vc = renderOnly();
  assert.equal(vc.memoryRoomDraft, 'customer_knowledge');
  assert.equal(vc.memoryPinOnAdd, true);

  const staleApprovalFromA = vc.onDecideApproval;
  const staleHoldFromA1 = vc.onStartHoldVoice;
  const staleRoomSetterFromA = vc.setMemoryRoomDraft;
  const stalePinToggleFromA = vc.onToggleMemoryPinOnAdd;
  const staleRemTimeFromA = vc.setReminderTimeDraft;
  const staleRemRepeatFromA = vc.setReminderRepeatDraft;
  const staleFilterFromA = vc.setMemoryFilter;

  // Load Robot A's memories and start optimistic delete (hangs!) -> R8-P1-05
  vc.onRefreshMemories();
  await settle();
  vc = renderOnly();
  assert.deepEqual(vc.memoryItems.map(m => m.id), ['mem-a1']);
  vc.onDeleteMemory('mem-a1');
  await settle();
  assert.equal(typeof rejectRobotADelete, 'function');

  // --- Phase 2: Switch to Robot B on SAME origin 192.168.50.1:5050! Inspect VERY FIRST render commit BEFORE effects! ---
  probeMode = 'xiaosuan';
  deviceKey = 'robot-b';
  const firstFrameB = renderOnly();
  assert.notEqual(firstFrameB.phase, 'awaiting', 'R8-P1-07: Robot B first commit must NOT leak phase=awaiting from Robot A');
  assert.equal(firstFrameB.memoryRoomDraft, 'user_long_term', 'R8-P1-07: Robot B first commit must NOT leak memoryRoomDraft');
  assert.equal(firstFrameB.memoryPinOnAdd, false, 'R8-P1-07: Robot B first commit must NOT leak memoryPinOnAdd');
  assert.equal(firstFrameB.liveState, 'idle', 'R8-P1-07: Robot B first commit must NOT leak liveState');
  assert.equal(firstFrameB.quietMode, false, 'R8-P1-07: Robot B first commit must NOT leak quietMode');
  assert.equal(firstFrameB.dogVolume, null, 'R8-P1-07: Robot B first commit must NOT leak dogVolume');
  assert.equal(firstFrameB.reminderTimeDraft, '10分钟后', 'R8-P1-07: Robot B first commit must NOT leak reminderTimeDraft');
  assert.equal(firstFrameB.reminderRepeatDraft, '', 'R8-P1-07: Robot B first commit must NOT leak reminderRepeatDraft');
  assert.equal(firstFrameB.memoryFilter, 'all', 'R8-P1-07: Robot B first commit must NOT leak memoryFilter');

  // Calling ALL retained Robot A setters + onDecideApproval MUST have ZERO effect on Robot B!
  staleRoomSetterFromA('robot_behavior');
  stalePinToggleFromA();
  staleRemTimeFromA('后天');
  staleRemRepeatFromA('weekly');
  staleFilterFromA('robot_behavior');
  staleApprovalFromA('appr-a', true);
  await settle();
  vc = renderOnly();
  assert.deepEqual(approvalCalls, [], 'R8-P1-08: retained Robot A onDecideApproval MUST emit 0 POSTs after switching to Robot B');
  assert.equal(vc.memoryRoomDraft, 'user_long_term', 'R8-P1-07: retained Robot A setMemoryRoomDraft must NOT mutate Robot B');
  assert.equal(vc.memoryPinOnAdd, false, 'R8-P1-07: retained Robot A onToggleMemoryPinOnAdd must NOT mutate Robot B');
  assert.equal(vc.reminderTimeDraft, '10分钟后', 'R8-P1-07: retained Robot A setReminderTimeDraft must NOT mutate Robot B');
  assert.equal(vc.reminderRepeatDraft, '', 'R8-P1-07: retained Robot A setReminderRepeatDraft must NOT mutate Robot B');
  assert.equal(vc.memoryFilter, 'all', 'R8-P1-07: retained Robot A setMemoryFilter must NOT mutate Robot B');

  // Load Robot B's memories, THEN reject Robot A's in-flight optimistic delete -> R8-P1-05!
  vc.onRefreshMemories();
  await settle();
  vc = renderOnly();
  assert.deepEqual(vc.memoryItems.map(m => m.id), ['mem-b1', 'mem-b2']);
  rejectRobotADelete();
  await settle();
  vc = renderOnly();
  assert.deepEqual(
    vc.memoryItems.map(m => m.id),
    ['mem-b1', 'mem-b2'],
    'R8-P1-05: delayed failure of Robot A optimistic onDeleteMemory MUST NOT roll back Robot A items into Robot B',
  );
  assert.equal(vc.memoryError, null, 'R8-P1-05: delayed failure of Robot A must NOT set Robot B memoryError');

  // --- Phase 3: R8-P1-06: On Robot B, edit item 1 -> cancel -> edit item 2 -> save writes item 2 text (NEVER item 1 text!) ---
  vc.onStartEditMemory(robotBMemories[0]);
  vc = renderOnly();
  assert.equal(vc.editingMemoryId, 'mem-b1');
  assert.equal(vc.editingMemoryText, 'B记忆一');
  vc.onCancelEditMemory();
  vc = renderOnly();
  assert.equal(vc.editingMemoryId, null);
  assert.equal(vc.editingMemoryText, '');
  vc.onStartEditMemory(robotBMemories[1]);
  vc = renderOnly();
  assert.equal(vc.editingMemoryId, 'mem-b2', 'R8-P1-06: editingMemoryId must update on Robot B');
  assert.equal(vc.editingMemoryText, 'B记忆二', 'R8-P1-06: editingMemoryText must update atomically on Robot B');
  assert.equal(vc.editingMemoryRoom, 'customer_knowledge');
  vc.onSaveEditMemory();
  await settle();
  vc = renderOnly();
  assert.equal(updatedMemoryPayloads.length, 1);
  assert.deepEqual(updatedMemoryPayloads[0], {
    deviceKey: 'robot-b',
    id: 'mem-b2',
    text: 'B记忆二',
    room: 'customer_knowledge',
  }, 'R8-P1-06: save on Robot B must submit item 2 text, never stale item 1 text');

  // --- Phase 4: R8-P2-02: Web normal release delivers onFinal; cancel & device-switch drop onFinal! ---
  sentMessages.length = 0;
  vc.onStartHoldVoice();
  vc = renderOnly();
  assert.equal(vc.listening, true);
  assert.equal(captureStartCount, 1);
  lastCaptureHandlers.onInterim('测试中');
  vc = renderOnly();
  assert.equal(vc.draft, '测试中');
  // Normal release (cancelled = false) calls active.stop(), NOT cancel!
  vc.onFinishHoldVoice(false);
  vc = renderOnly();
  assert.equal(captureStoppedCount, 1, 'R8-P2-02: Web normal release must call active.stop()');
  // recognition.onend emits onFinal + onEnd AFTER stopListening(false) -> MUST submit 1 message!
  lastCaptureHandlers.onFinal('你好机器狗');
  lastCaptureHandlers.onEnd();
  await settle();
  vc = renderOnly();
  assert.deepEqual(sentMessages, [{ deviceKey: 'robot-b', text: '你好机器狗' }], 'R8-P2-02: Web normal release must preserve legal trailing onFinal');

  // Cancel release (cancelled = true) MUST drop late onFinal!
  sentMessages.length = 0;
  vc.onStartHoldVoice();
  vc = renderOnly();
  vc.onFinishHoldVoice(true);
  vc = renderOnly();
  assert.ok(captureCancelledCount >= 1);
  lastCaptureHandlers.onFinal('误触不该发');
  lastCaptureHandlers.onEnd();
  await settle();
  assert.deepEqual(sentMessages, [], 'R8-P2-02: slide-up cancel must drop late onFinal');

  // Normal release followed by device switch BEFORE onFinal arrives MUST drop late onFinal!
  sentMessages.length = 0;
  vc.onStartHoldVoice();
  vc = renderOnly();
  const bHandlers = lastCaptureHandlers;
  vc.onFinishHoldVoice(false);
  vc = renderOnly();
  // --- Phase 5: R8-P1-09: ABA (A -> B -> A) AND post-unmount retained onStartHoldVoice MUST start 0 captures! ---
  deviceKey = 'robot-a';
  vc = renderOnly();
  await settle();
  vc = renderOnly();
  // Late onFinal from Robot B's finishing capture arrives after switching back to A -> MUST NOT submit!
  bHandlers.onFinal('跨设备迟到');
  bHandlers.onEnd();
  await settle();
  assert.deepEqual(sentMessages, [], 'R8-P2-02: device switch during Web stop drain must drop late onFinal');

  // Invoke first-gen Robot A retained onStartHoldVoice after ABA (A -> B -> A)!
  const startsBeforeAba = captureStartCount;
  staleHoldFromA1();
  assert.equal(captureStartCount, startsBeforeAba, 'R8-P1-09: ABA (A->B->A) retained gen-1 onStartHoldVoice must start 0 captures');

  // Unmount and invoke current-gen retained onStartHoldVoice -> MUST start 0 captures!
  const holdBeforeUnmount = vc.onStartHoldVoice;
  for (const eff of effects) eff?.cleanup?.();
  holdBeforeUnmount();
  assert.equal(captureStartCount, startsBeforeAba, 'R8-P1-09: post-unmount retained onStartHoldVoice must start 0 captures');
});

test('R9-D1 / R9-D2: blocks cross-device memory fetch during !scopeReady switch, isolates retained memory edit/setOpen closures, preserves delete rollback across onResetConversation, dedupes same-render approval/hold voice, and guards real React 19.2.3 useLayoutEffect unmount', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { flushSync } = await import('react-dom');
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');

  const runScenario = async (useRealReact) => {
    let deviceKey = 'robot-a';
    let probeMode = 'conversation';
    let captureStartCount = 0;
    let captureStoppedCount = 0;
    let captureCancelledCount = 0;
    let lastCaptureHandlers = null;
    let rejectRobotADelete = null;
    const memoryFetches = [];
    const updatedMemoryPayloads = [];
    const approvalCalls = [];
    const sentMessages = [];
    const robotAMemories = [
      { id: 'mem-a1', text: 'A记忆1', room: 'user_long_term', pinned: false, updatedAt: '2026-12-14T00:00:00Z' },
    ];
    const robotBMemories = [
      { id: 'mem-b1', text: 'B记忆一', room: 'user_long_term', pinned: false, updatedAt: '2026-12-14T00:00:01Z' },
      { id: 'mem-b2', text: 'B记忆二', room: 'customer_knowledge', pinned: true, updatedAt: '2026-12-14T00:00:02Z' },
    ];

    const slots = [];
    const effects = [];
    const pendingEffects = [];
    let cursor = 0;
    const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
    const reactStub = useRealReact ? React : {
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
        return [slots[i], v => {
          slots[i] = typeof v === 'function' ? v(slots[i]) : v;
        }];
      },
      useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
      useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
      useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
      useEffect(eff, d) {
        const i = cursor++;
        if (changed(slots[i]?.deps, d)) {
          pendingEffects.push(() => {
            slots[i]?.cleanup?.();
            slots[i] = { cleanup: eff(), deps: d };
            effects[i] = slots[i];
          });
        }
      },
    };

    const mockSvc = {
      LingtuVoiceChatError: class extends Error {},
      DEFAULT_XIAOSUAN_STATUS: {
        ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: null,
        role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
        soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
      },
      DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
      DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
      DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
      EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
      DEFAULT_LEGACY_CAPABILITIES: {
        profile: 'companion', profileName: '陪伴', profiles: [],
        modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
        hardware: { camera: true, navigation: true, brainstem: true },
        moduleList: [],
        memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge', 'episodic_events', 'robot_behavior'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
        overrides: {}, hasOverrides: false,
      },
      formatTimerCountdown: () => '00:00',
      formatXiaosuanEmotionLabel: () => '开心',
      formatXiaosuanLiveStateLabel: s => s,
      formatXiaosuanRoleShortName: s => s,
      formatXiaosuanVoiceShortName: s => s,
      resolveRobotVoiceOrigin: ({ endpoint }) => endpoint ?? null,
      detectSpeechInputMode: async () => 'web',
      startSpeechInputCapture: (handlers) => {
        captureStartCount += 1;
        lastCaptureHandlers = handlers;
        return {
          stop: () => { captureStoppedCount += 1; },
          cancel: () => { captureCancelledCount += 1; },
        };
      },
      speakRobotVoiceReply: () => {},
      stopRobotVoiceReply: () => {},
      probeLingtuVoiceService: async ({ origin }) => (
        probeMode === 'conversation'
          ? { mode: 'conversation', serviceOrigin: origin, defaultModel: 'default', initialStatus: null }
          : {
            mode: 'xiaosuan',
            serviceOrigin: origin,
            defaultModel: null,
            initialStatus: {
              ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
              role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
              soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
            },
          }
      ),
      createLingtuVoiceConversation: async () => (deviceKey === 'robot-a' ? 'conv-a' : 'conv-b'),
      readLingtuVoiceConversation: async (_opts, convId) => ({
        messages: [],
        turns: [],
        approvals: convId === 'conv-a'
          ? [{ approvalId: 'appr-a', state: 'pending', action: 'move', summary: '前进' }]
          : [],
      }),
      readXiaosuanVoiceTranscript: async () => ({ messages: [], turns: [], approvals: [] }),
      sendLingtuVoiceMessage: async (_opts, payload) => {
        sentMessages.push({ deviceKey, text: payload.text });
        return { kind: 'instruction', replyText: '收到', boardSpoke: true };
      },
      decideLingtuVoiceApproval: async (_opts, convId, approvalId, approved) => {
        approvalCalls.push({ deviceKey, convId, approvalId, approved });
        await new Promise(r => setImmediate(r));
        return { ok: true };
      },
      cancelLingtuVoiceTurn: async () => ({}),
      fetchXiaosuanStatus: async () => ({
        ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
        role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
        soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
      }),
      fetchXiaosuanPersona: async () => ({ roles: [], voices: [], roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算' }),
      readXiaosuanCapabilities: async () => ({
        profile: 'companion', profileName: '陪伴', profiles: [],
        modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
        hardware: { camera: true, navigation: true, brainstem: true },
        moduleList: [],
        memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
        overrides: {}, hasOverrides: false,
      }),
      fetchVoiceMemories: async ({ origin }) => {
        memoryFetches.push({ deviceKey, origin });
        const items = origin.includes('50.1:') ? robotAMemories : robotBMemories;
        return {
          memories: items,
          roomCounts: { user_long_term: items.length, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
          rollingSummary: '',
          workingTurnCount: 0,
        };
      },
      deleteVoiceMemory: async () => new Promise((_resolve, reject) => {
        rejectRobotADelete = () => reject(new Error('network_fail'));
      }),
      updateVoiceMemory: async (_opts, payload) => {
        updatedMemoryPayloads.push({ deviceKey, ...payload });
        return { message: '已保存' };
      },
      clearVoiceSessionMemory: async () => ({ message: '已清空' }),
      fetchVoiceReminders: async () => [],
      getTimers: async () => null,
      wakeXiaosuanVoice: async () => ({ message: '已唤醒', status: mockSvc.DEFAULT_XIAOSUAN_STATUS }),
      stopXiaosuanVoice: async () => ({ message: '已停止' }),
      triggerXiaosuanEstop: async () => ({}),
      triggerLingtuMotionStop: async () => true,
      setXiaosuanQuietMode: async () => ({ enabled: false, volume: null, message: '' }),
      setXiaosuanVolume: async () => ({ volume: 65, message: '' }),
      fetchXiaosuanSoundConfig: async () => mockSvc.DEFAULT_XIAOSUAN_SOUND_CONFIG,
      updateXiaosuanSoundConfig: async () => ({ config: mockSvc.DEFAULT_XIAOSUAN_SOUND_CONFIG, message: '' }),
      playXiaosuanEarcon: async () => ({ ok: true, message: '' }),
      updateXiaosuanPersona: async () => ({ roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: '' }),
      addVoiceMemory: async () => ({ message: 'ok' }),
      addVoiceReminder: async () => ({ message: 'ok' }),
      snoozeVoiceReminder: async () => ({ message: 'ok' }),
      deleteVoiceReminder: async () => ({ message: 'ok' }),
      sendBroadcast: async () => ({ message: 'ok' }),
      runBriefing: async () => ({ message: 'ok' }),
      startTimer: async () => ({ timer: null, message: '' }),
      pauseTimer: async () => ({ timer: null, message: '' }),
      resumeTimer: async () => ({ timer: null, message: '' }),
      cancelTimer: async () => ({ message: '' }),
      updateXiaosuanCapabilities: async () => ({ capabilities: mockSvc.DEFAULT_LEGACY_CAPABILITIES, message: '' }),
    };

    const compiled = ts.transpileModule(hookSrc, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const mod = { exports: {} };
    vm.runInNewContext(compiled, {
      module: mod,
      exports: mod.exports,
      AbortController,
      Date,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const { useRobotVoiceChat } = mod.exports;

    const getProps = () => ({
      appActive: true,
      connected: true,
      endpoint: deviceKey === 'robot-a' ? 'http://192.168.50.1:5050' : 'http://192.168.50.2:5050',
      deviceSessionKey: deviceKey,
      allowLocalHttp: true,
      volumePercent: 70,
      voiceReplyEnabled: false,
      onToggleVoiceReply: () => {},
    });

    if (!useRealReact) {
      const renderOnly = () => { cursor = 0; return useRobotVoiceChat(getProps()); };
      const flushEffects = () => { while (pendingEffects.length) pendingEffects.shift()(); };
      const settle = async () => {
        for (let i = 0; i < 8; i += 1) {
          flushEffects();
          await new Promise(r => setImmediate(r));
        }
      };

      let vc = renderOnly();
      flushEffects();
      vc.setOpen(true);
      vc = renderOnly();
      await settle();
      vc = renderOnly();
      assert.equal(vc.phase, 'awaiting');

      // D2(d): Same-render double onDecideApproval MUST emit only 1 POST!
      vc.onDecideApproval('appr-a', false);
      vc.onDecideApproval('appr-a', true);
      await settle();
      vc = renderOnly();
      assert.deepEqual(
        approvalCalls,
        [{ deviceKey: 'robot-a', convId: 'conv-a', approvalId: 'appr-a', approved: false }],
        'R9-D2(d): same-render double onDecideApproval must emit only 1 POST',
      );

      // D2(e): Same-render onStartHoldVoice + onFinishHoldVoice(true/false) MUST work synchronously!
      const cancelBefore = captureCancelledCount;
      vc.onStartHoldVoice();
      vc.onFinishHoldVoice(true);
      vc = renderOnly();
      assert.equal(vc.listening, false, 'R9-D2(e): same-render slide cancel must clear listening');
      assert.equal(captureCancelledCount, cancelBefore + 1, 'R9-D2(e): same-render slide cancel must cancel active capture');
      lastCaptureHandlers.onFinal('should-not-send');
      await settle();
      assert.deepEqual(sentMessages, [], 'R9-D2(e): cancelled same-render capture must drop onFinal');

      const stopBefore = captureStoppedCount;
      vc.onStartHoldVoice();
      vc.onFinishHoldVoice(false);
      vc = renderOnly();
      assert.equal(vc.listening, false, 'R9-D2(e): same-render normal finish must clear listening');
      assert.equal(captureStoppedCount, stopBefore + 1, 'R9-D2(e): same-render normal finish must stop active capture');

      // D2(b): onResetConversation during in-flight failed onDeleteMemory MUST NOT strand memoryBusyId!
      vc.setActiveTab('memory');
      vc = renderOnly();
      await settle();
      vc = renderOnly();
      assert.deepEqual(vc.memoryItems.map(i => i.id), ['mem-a1']);
      vc.onDeleteMemory('mem-a1');
      vc = renderOnly();
      assert.equal(vc.memoryBusyId, 'mem-a1');
      vc.onResetConversation();
      await settle();
      rejectRobotADelete();
      await settle();
      vc = renderOnly();
      assert.equal(vc.memoryBusyId, null, 'R9-D2(b): failed delete after onResetConversation must clear memoryBusyId');
      assert.deepEqual(vc.memoryItems.map(i => i.id), ['mem-a1'], 'R9-D2(b): failed delete after onResetConversation must roll back memoryItems');
      assert.ok(vc.memoryError, 'R9-D2(b): failed delete after onResetConversation must report memoryError');

      // D1 & D2(c): Switch Robot A (activeTab='memory') -> Robot B (different origin)!
      const oldCloseFromA = vc.setOpen;
      memoryFetches.length = 0;
      deviceKey = 'robot-b';
      vc = renderOnly();
      assert.equal(vc.memoryItems.length, 0);
      flushEffects();
      vc = renderOnly();
      await settle();
      vc = renderOnly();
      assert.equal(
        memoryFetches.some(call => call.deviceKey === 'robot-b' && call.origin.includes('50.1:')),
        false,
        `R9-D1: switching A(memory)->B MUST emit 0 fetches to Robot A origin, got ${JSON.stringify(memoryFetches)}`,
      );
      assert.equal(vc.activeTab, 'chat');
      assert.deepEqual(Array.from(vc.memoryItems, i => i.id), [], 'R9-D1: Robot B must NOT receive Robot A memories');

      // D2(a): Retained setEditingMemoryText from mem-b1 MUST NOT overwrite mem-b2!
      vc.onRefreshMemories();
      await settle();
      vc = renderOnly();
      vc.onStartEditMemory(robotBMemories[0]);
      vc = renderOnly();
      const lateSetterFromB1 = vc.setEditingMemoryText;
      vc.onCancelEditMemory();
      vc = renderOnly();
      vc.onStartEditMemory(robotBMemories[1]);
      vc = renderOnly();
      lateSetterFromB1('text-from-mem-b1');
      vc = renderOnly();
      vc.onSaveEditMemory();
      await settle();
      assert.deepEqual(
        updatedMemoryPayloads,
        [{ deviceKey: 'robot-b', id: 'mem-b2', text: 'B记忆二', room: 'customer_knowledge' }],
        'R9-D2(a): retained setEditingMemoryText from mem-b1 must NOT overwrite mem-b2',
      );

      // D2(c): Retained setOpen(false) from Robot A MUST NOT close Robot B or cancel B's voice capture!
      vc = renderOnly();
      vc.onStartHoldVoice();
      vc = renderOnly();
      const cancelBeforeOldClose = captureCancelledCount;
      oldCloseFromA(false);
      vc = renderOnly();
      assert.equal(vc.open, true, 'R9-D2(c): retained Robot A setOpen(false) must NOT close Robot B');
      assert.equal(vc.listening, true, 'R9-D2(c): retained Robot A setOpen(false) must NOT stop Robot B voice capture');
      assert.equal(captureCancelledCount, cancelBeforeOldClose);
      for (const eff of effects) eff?.cleanup?.();
      return;
    }

    // D1 + D2(f): Real React 19.2.3 StrictMode mount + cross-device switch + Replacement useLayoutEffect unmount!
    const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {}, activeElement: null, body: null };
    const prevWindow = globalThis.window;
    globalThis.window = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
    doc.defaultView = globalThis.window;
    const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
    const root = createRoot(container);
    let vc = null;
    function Harness() {
      vc = useRobotVoiceChat(getProps());
      return null;
    }
    const render = (Comp = Harness) => flushSync(() => root.render(React.createElement(React.StrictMode, null, React.createElement(Comp))));
    const settleReal = async () => { for (let i = 0; i < 10; i += 1) await new Promise(r => setImmediate(r)); };
    try {
      render();
      await settleReal();
      flushSync(() => vc.setOpen(true));
      await settleReal();
      assert.equal(vc.phase, 'awaiting', 'React 19 StrictMode mount must stay functional');
      assert.equal(vc.speechSupported, true);

      flushSync(() => vc.setActiveTab('memory'));
      await settleReal();
      assert.deepEqual(vc.memoryItems.map(i => i.id), ['mem-a1']);

      memoryFetches.length = 0;
      deviceKey = 'robot-b';
      render();
      await settleReal();
      assert.equal(
        memoryFetches.some(call => call.deviceKey === 'robot-b' && call.origin.includes('50.1:')),
        false,
        `R9-D1 (React 19.2.3): switching A(memory)->B must emit 0 fetches to A origin, got ${JSON.stringify(memoryFetches)}`,
      );
      assert.equal(vc.activeTab, 'chat');
      assert.deepEqual(Array.from(vc.memoryItems, i => i.id), [], 'R9-D1 (React 19.2.3): Robot B must not leak Robot A memories');

      const retainedStartHold = vc.onStartHoldVoice;
      const startsBeforeUnmount = captureStartCount;
      function Replacement() {
        React.useLayoutEffect(() => {
          retainedStartHold();
        }, []);
        return null;
      }
      render(Replacement);
      await settleReal();
      retainedStartHold();
      assert.equal(
        captureStartCount,
        startsBeforeUnmount,
        'R9-D2(f) (React 19.2.3): Replacement useLayoutEffect invoking retained onStartHoldVoice must start 0 captures',
      );
    } finally {
      flushSync(() => root.unmount());
      await settleReal();
      globalThis.window = prevWindow;
    }
  };

  await runScenario(false);
  await runScenario(true);
});

test('R10-P1-05 / R10-P1-06 / R10-P2-05 / R10-P2-06: first-render cross-device submit isolation, same-render double submit/broadcast dedupe, React 19 StrictMode open-close-reopen recovery, and retained edit save/cancel guard', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { flushSync } = await import('react-dom');
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const baseMockSvc = () => ({
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: {
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    },
    DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
    DEFAULT_LEGACY_CAPABILITIES: {
      profile: 'companion', profileName: '陪伴', profiles: [],
      modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
      hardware: { camera: true, navigation: true, brainstem: true },
      moduleList: [],
      memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
      overrides: {}, hasOverrides: false,
    },
    formatTimerCountdown: () => '00:00',
    formatXiaosuanEmotionLabel: () => '开心',
    formatXiaosuanLiveStateLabel: s => s,
    formatXiaosuanRoleShortName: s => s,
    formatXiaosuanVoiceShortName: s => s,
    resolveRobotVoiceOrigin: ({ host }) => (host ? `http://${host}:5050` : null),
    detectSpeechInputMode: async () => 'none',
    startSpeechInputCapture: () => ({ stop() {}, cancel() {} }),
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    createLingtuVoiceConversation: async ({ origin }) => (origin.includes('.1:') ? 'conv-a' : 'conv-b'),
    readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    readXiaosuanVoiceTranscript: async () => ({ messages: [], turns: [], approvals: [] }),
    fetchXiaosuanStatus: async () => ({
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    }),
    fetchXiaosuanPersona: async () => ({ roles: [], voices: [], roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算' }),
    readXiaosuanCapabilities: async () => ({
      profile: 'companion', profileName: '陪伴', profiles: [],
      modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
      hardware: { camera: true, navigation: true, brainstem: true },
      moduleList: [],
      memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
      overrides: {}, hasOverrides: false,
    }),
    fetchVoiceReminders: async () => [],
    mergeCapabilitiesSnapshot: (_prev, next) => next,
    cancelLingtuVoiceTurn: async () => ({}),
    decideLingtuVoiceApproval: async () => ({ ok: true }),
    wakeXiaosuanVoice: async () => ({ message: '已唤醒', status: { liveState: 'listening' } }),
    stopXiaosuanVoice: async () => ({ message: '已停' }),
    triggerXiaosuanEstop: async () => ({}),
    triggerLingtuMotionStop: async () => true,
    setXiaosuanQuietMode: async () => ({ enabled: false, volume: null, message: '' }),
    setXiaosuanVolume: async () => ({ volume: 65, message: '' }),
    fetchXiaosuanSoundConfig: async () => ({ safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }),
    updateXiaosuanSoundConfig: async () => ({ config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }, message: '' }),
    playXiaosuanEarcon: async () => ({ ok: true, message: '' }),
    updateXiaosuanPersona: async () => ({ roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: '' }),
    addVoiceMemory: async () => ({ message: 'ok' }),
    deleteVoiceMemory: async () => ({ message: 'ok' }),
    pinVoiceMemory: async () => ({ message: 'ok' }),
    clearVoiceSessionMemory: async () => ({ message: 'ok' }),
    addVoiceReminder: async () => ({ message: 'ok' }),
    snoozeVoiceReminder: async () => ({ message: 'ok' }),
    deleteVoiceReminder: async () => ({ message: 'ok' }),
    runBriefing: async () => ({ message: 'ok' }),
    startTimer: async () => ({ timer: null, message: 'ok' }),
    pauseTimer: async () => ({ timer: null, message: 'ok' }),
    resumeTimer: async () => ({ timer: null, message: 'ok' }),
    cancelTimer: async () => ({ message: '' }),
    updateXiaosuanCapabilities: async () => ({ capabilities: null, message: '' }),
  });

  // 1. R10-P1-05 + R10-P1-06 + R10-P2-06 (stub harness for exact render/effect control)
  {
    const slots = []; const effects = []; const pendingEffects = [];
    let cursor = 0;
    const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
    const reactStub = {
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
        return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
      },
      useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
      useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
      useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
      useEffect(eff, d) {
        const i = cursor++;
        if (changed(slots[i]?.deps, d)) {
          pendingEffects.push(() => {
            slots[i]?.cleanup?.();
            slots[i] = { cleanup: eff(), deps: d };
            effects[i] = slots[i];
          });
        }
      },
    };

    const sentMessages = [];
    const sentBroadcasts = [];
    const updatedMemories = [];
    let deviceKey = 'robot-a';
    const bMemories = [
      { id: 'mem-1', text: '第一条记忆', room: 'user_long_term', pinned: false, updatedAt: '2026-12-14T00:00:00Z' },
      { id: 'mem-2', text: '第二条记忆', room: 'customer_knowledge', pinned: false, updatedAt: '2026-12-14T00:00:01Z' },
    ];
    let resolveSend = null;
    let resolveBroadcast = null;
    const mockSvc = {
      ...baseMockSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: origin.includes('.2:') ? 'xiaosuan' : 'conversation',
        serviceOrigin: origin,
        defaultModel: 'lingtu-default',
        initialStatus: null,
      }),
      sendLingtuVoiceMessage: async ({ origin }, payload) => {
        sentMessages.push({ deviceKey, origin, conversationId: payload.conversationId, text: payload.text });
        if (!resolveSend) {
          return new Promise(res => {
            resolveSend = () => res({ kind: 'turn', turnId: 't1', state: 'running' });
          });
        }
        return { kind: 'turn', turnId: 't-extra', state: 'running' };
      },
      sendBroadcast: async ({ origin }, text) => {
        sentBroadcasts.push({ deviceKey, origin, text });
        return new Promise(res => {
          resolveBroadcast = () => res({ message: '已传话' });
        });
      },
      fetchVoiceMemories: async () => ({
        memories: bMemories,
        roomCounts: { user_long_term: 1, customer_knowledge: 1, episodic_events: 0, robot_behavior: 0 },
        rollingSummary: '',
        workingTurnCount: 0,
      }),
      updateVoiceMemory: async (_opts, payload) => {
        updatedMemories.push(payload);
        return { message: '已保存' };
      },
    };

    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const renderOnly = () => {
      cursor = 0;
      return mod.exports.useRobotVoiceChat({
        appActive: true,
        connected: true,
        host: deviceKey === 'robot-a' ? '192.168.50.1' : '192.168.50.2',
        deviceSessionKey: deviceKey,
        allowLocalHttp: true,
        volumePercent: 80,
        voiceReplyEnabled: false,
        onToggleVoiceReply() {},
      });
    };
    const flushEffects = () => { while (pendingEffects.length) pendingEffects.shift()(); };
    const settle = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

    let vc = renderOnly(); flushEffects(); await settle();
    vc = renderOnly();
    vc.setOpen(true);
    vc = renderOnly(); flushEffects(); await settle();
    vc = renderOnly(); flushEffects(); await settle();
    vc = renderOnly();
    assert.equal(vc.phase, 'ready');

    // R10-P1-06: Two synchronous onSubmit('A-msg') calls within the SAME render (no re-render) MUST emit only 1 request!
    vc.onSubmit('A-msg');
    vc.onSubmit('A-msg');
    await settle();
    assert.equal(sentMessages.length, 1, `R10-P1-06: same-render double onSubmit must emit strictly 1 request, got ${sentMessages.length}`);
    assert.equal(sentMessages[0].conversationId, 'conv-a');
    resolveSend();
    await settle();
    vc = renderOnly(); flushEffects();

    // R10-P1-05: Switch to Robot B -> call new controller's onSubmit('B-msg') on B's FIRST render BEFORE reset useEffect runs!
    sentMessages.length = 0;
    deviceKey = 'robot-b';
    vc = renderOnly();
    vc.onSubmit('B-msg');
    await settle();
    assert.deepEqual(sentMessages, [], `R10-P1-05: first-render onSubmit on Robot B must NOT send Robot A conv-a, got ${JSON.stringify(sentMessages)}`);

    // Flush Robot B reset & connect effects (Robot B is xiaosuan mode).
    flushEffects();
    vc = renderOnly(); flushEffects(); await settle();
    vc = renderOnly(); flushEffects(); await settle();
    vc = renderOnly();

    // R10-P1-06 (broadcast): Two synchronous onSendBroadcast calls within the SAME render MUST emit only 1 broadcast!
    vc.onSendBroadcast('广播测试');
    vc.onSendBroadcast('广播测试');
    await settle();
    assert.equal(sentBroadcasts.length, 1, 'R10-P1-06: same-render double onSendBroadcast must emit strictly 1 request');
    resolveBroadcast();
    await settle();
    vc = renderOnly();

    // R10-P2-06: Retain onSaveEditMemory and onCancelEditMemory from editing mem-1, switch to editing mem-2, then call retained mem-1 callbacks!
    vc.onRefreshMemories();
    await settle();
    vc = renderOnly();
    vc.onStartEditMemory(bMemories[0]);
    vc = renderOnly();
    const staleSaveFromMem1 = vc.onSaveEditMemory;
    const staleCancelFromMem1 = vc.onCancelEditMemory;
    vc.onStartEditMemory(bMemories[1]);
    vc = renderOnly();
    assert.equal(vc.editingMemoryId, 'mem-2');
    staleSaveFromMem1();
    staleCancelFromMem1();
    await settle();
    vc = renderOnly();
    assert.deepEqual(updatedMemories, [], 'R10-P2-06: retained onSaveEditMemory from mem-1 must NOT submit mem-1');
    assert.equal(vc.editingMemoryId, 'mem-2', 'R10-P2-06: retained onSave/onCancel from mem-1 must NOT close mem-2 editor');
    for (const eff of effects) eff?.cleanup?.();
  }

  // 2. R10-P2-05: Real React 19.2.3 StrictMode open -> immediate close -> reopen MUST recover from connecting to ready!
  {
    const probeResolvers = [];
    let activeProbeCount = 0;
    const mockSvc = {
      ...baseMockSvc(),
      probeLingtuVoiceService: ({ origin, signal }) => {
        activeProbeCount += 1;
        return new Promise((resolve, reject) => {
          if (signal?.aborted) { reject(new Error('aborted')); return; }
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          probeResolvers.push(() => resolve({ mode: 'instruction', serviceOrigin: origin, defaultModel: 'lingtu-default', initialStatus: null }));
        });
      },
      sendLingtuVoiceMessage: async () => ({ kind: 'instruction', replyText: 'ok', boardSpoke: true }),
      sendBroadcast: async () => ({ message: 'ok' }),
      fetchVoiceMemories: async () => ({
        memories: [], roomCounts: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
        rollingSummary: '', workingTurnCount: 0,
      }),
      updateVoiceMemory: async () => ({ message: 'ok' }),
    };
    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require(name) {
        if (name === 'react') return React;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const { useRobotVoiceChat } = mod.exports;
    const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {}, activeElement: null, body: null };
    const prevWindow = globalThis.window;
    globalThis.window = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
    doc.defaultView = globalThis.window;
    const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
    const root = createRoot(container);
    let vc = null;
    function StrictHarness() {
      vc = useRobotVoiceChat({
        appActive: true,
        connected: true,
        host: '192.168.50.9',
        deviceSessionKey: 'robot-strict',
        allowLocalHttp: true,
        volumePercent: 80,
        voiceReplyEnabled: false,
        onToggleVoiceReply() {},
      });
      return null;
    }
    const settleReal = async () => { for (let i = 0; i < 10; i += 1) await new Promise(r => setImmediate(r)); };
    try {
      flushSync(() => root.render(React.createElement(React.StrictMode, null, React.createElement(StrictHarness))));
      await settleReal();
      // Open -> settle into connecting -> close -> verify React state exits connecting -> reopen -> verify fresh probe reaches ready!
      flushSync(() => vc.setOpen(true));
      await settleReal();
      assert.equal(vc.phase, 'connecting', 'R10-P2-05: opened panel with pending probe must be connecting');
      flushSync(() => vc.setOpen(false));
      await settleReal();
      assert.notEqual(vc.phase, 'connecting', 'R10-P2-05: closing while connecting must reset React state out of connecting');
      const probesBeforeReopen = activeProbeCount;
      flushSync(() => vc.setOpen(true));
      await settleReal();
      assert.equal(vc.phase, 'connecting');
      assert.ok(activeProbeCount > probesBeforeReopen, 'R10-P2-05: reopening must launch a fresh probe instead of sticking on connecting');
      // Also verify immediate close -> reopen without settling in between recovers cleanly!
      const probesBeforeRapidReopen = activeProbeCount;
      flushSync(() => vc.setOpen(false));
      flushSync(() => vc.setOpen(true));
      await settleReal();
      assert.ok(activeProbeCount > probesBeforeRapidReopen, 'R10-P2-05: rapid close->reopen must launch a fresh probe');
      probeResolvers[probeResolvers.length - 1]();
      await settleReal();
      assert.equal(vc.phase, 'ready', 'R10-P2-05: reopened panel under React 19 StrictMode must reach ready');
    } finally {
      flushSync(() => root.unmount());
      await settleReal();
      globalThis.window = prevWindow;
    }
  }
});

test('R11-P1-02 / R11-P1-03 / R11-P2-04: E-Stop aborts submit re-probe with zero delayed dispatch, Robot B first render blocks memory/reminder/persona mutations and rollbacks, and synchronous setOpen+onSubmit creates strictly one conversation', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { flushSync } = await import('react-dom');
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const makeBaseMockSvc = () => ({
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: {
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    },
    DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
    DEFAULT_LEGACY_CAPABILITIES: {
      profile: 'companion', profileName: '陪伴', profiles: [],
      modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
      hardware: { camera: true, navigation: true, brainstem: true },
      moduleList: [],
      memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
      overrides: {}, hasOverrides: false,
    },
    formatTimerCountdown: () => '00:00',
    formatXiaosuanEmotionLabel: () => '开心',
    formatXiaosuanLiveStateLabel: s => s,
    formatXiaosuanRoleShortName: s => s,
    formatXiaosuanVoiceShortName: s => s,
    resolveRobotVoiceOrigin: ({ host }) => (host ? `http://${host}:5050` : null),
    detectSpeechInputMode: async () => 'none',
    startSpeechInputCapture: () => ({ stop() {}, cancel() {} }),
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    createLingtuVoiceConversation: async () => 'conv-1',
    readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    readXiaosuanVoiceTranscript: async () => ({ messages: [], turns: [], approvals: [] }),
    fetchXiaosuanStatus: async () => ({
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    }),
    fetchXiaosuanPersona: async () => ({ roles: [], voices: [], roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算' }),
    readXiaosuanCapabilities: async () => ({
      profile: 'companion', profileName: '陪伴', profiles: [],
      modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: false, vision_nav: true },
      hardware: { camera: true, navigation: true, brainstem: true },
      moduleList: [],
      memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
      overrides: {}, hasOverrides: false,
    }),
    fetchVoiceMemories: async () => ({
      memories: [], roomCounts: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
      rollingSummary: '', workingTurnCount: 0,
    }),
    fetchVoiceReminders: async () => [],
    getTimers: async () => null,
    mergeCapabilitiesSnapshot: (_prev, next) => next,
    cancelLingtuVoiceTurn: async () => ({}),
    decideLingtuVoiceApproval: async () => ({ ok: true }),
    wakeXiaosuanVoice: async () => ({ message: '已唤醒', status: { liveState: 'listening' } }),
    stopXiaosuanVoice: async () => ({ message: '已停' }),
    triggerXiaosuanEstop: async () => ({}),
    triggerLingtuMotionStop: async () => true,
    setXiaosuanQuietMode: async () => ({ enabled: false, volume: null, message: '' }),
    setXiaosuanVolume: async () => ({ volume: 65, message: '' }),
    fetchXiaosuanSoundConfig: async () => ({ safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }),
    updateXiaosuanSoundConfig: async () => ({ config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }, message: '' }),
    playXiaosuanEarcon: async () => ({ ok: true, message: '' }),
    updateXiaosuanPersona: async () => ({ roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: '' }),
    addVoiceMemory: async () => ({ message: 'ok' }),
    updateVoiceMemory: async () => ({ message: 'ok' }),
    deleteVoiceMemory: async () => ({ message: 'ok' }),
    pinVoiceMemory: async () => ({ message: 'ok' }),
    clearVoiceSessionMemory: async () => ({ message: 'ok' }),
    addVoiceReminder: async () => ({ message: 'ok' }),
    snoozeVoiceReminder: async () => ({ message: 'ok' }),
    deleteVoiceReminder: async () => ({ message: 'ok' }),
    sendBroadcast: async () => ({ message: 'ok' }),
    runBriefing: async () => ({ message: 'ok' }),
    startTimer: async () => ({ timer: null, message: 'ok' }),
    pauseTimer: async () => ({ timer: null, message: 'ok' }),
    resumeTimer: async () => ({ timer: null, message: 'ok' }),
    cancelTimer: async () => ({ message: '' }),
    updateXiaosuanCapabilities: async () => ({ capabilities: null, message: '' }),
    sendLingtuVoiceMessage: async () => ({ kind: 'instruction', replyText: 'ok', boardSpoke: true }),
  });

  const makeStubHarness = (mockSvc, getProps) => {
    const slots = []; const effects = []; const pendingEffects = [];
    let cursor = 0;
    const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
    const reactStub = {
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
        return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
      },
      useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
      useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
      useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
      useEffect(eff, d) {
        const i = cursor++;
        if (changed(slots[i]?.deps, d)) {
          pendingEffects.push(() => {
            slots[i]?.cleanup?.();
            slots[i] = { cleanup: eff(), deps: d };
            effects[i] = slots[i];
          });
        }
      },
    };
    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const renderOnly = () => {
      cursor = 0;
      return mod.exports.useRobotVoiceChat(getProps());
    };
    const flushEffects = () => { while (pendingEffects.length) pendingEffects.shift()(); };
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    const cleanup = () => { for (const eff of effects) eff?.cleanup?.(); };
    return { renderOnly, flushEffects, settle, cleanup };
  };

  // 1. R11-P1-02: Panel probe fails (unavailable) -> onSubmit('walk forward') starts re-probe ->
  //    onEstopVoice() fires BEFORE probe resolves -> probe resolves ignoring abort signal ->
  //    ZERO sendLingtuVoiceMessage calls, busy === false, pending bubble cleared!
  {
    let probeCall = 0;
    let resolveSecondProbe = null;
    const sentTexts = [];
    const mockSvc = {
      ...makeBaseMockSvc(),
      probeLingtuVoiceService: async ({ origin }) => {
        probeCall += 1;
        if (probeCall <= 2) {
          // 1st background auto-probe + 2nd panel open probe both fail -> panel enters unavailable.
          throw new Error('offline');
        }
        if (probeCall === 3) {
          // Submit-initiated re-probe hangs and intentionally ignores AbortSignal!
          return new Promise(res => {
            resolveSecondProbe = () => res({ mode: 'instruction', serviceOrigin: origin, defaultModel: 'lingtu-default', initialStatus: null });
          });
        }
        return { mode: 'instruction', serviceOrigin: origin, defaultModel: 'lingtu-default', initialStatus: null };
      },
      sendLingtuVoiceMessage: async (_t, payload) => {
        sentTexts.push(payload.text);
        return { kind: 'instruction', replyText: '收到', boardSpoke: true };
      },
    };
    const h = makeStubHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.1', deviceSessionKey: 'robot-estop',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.phase, 'unavailable', 'R11-P1-02: initial failed probe must place panel in unavailable');

      // Submit while unavailable launches submit re-probe!
      vc.onSubmit('walk forward');
      vc = h.renderOnly();
      assert.equal(typeof resolveSecondProbe, 'function', 'R11-P1-02: submit on unavailable must launch re-probe');
      assert.equal(vc.busy, true);

      // E-Stop fires BEFORE re-probe resolves!
      vc.onEstopVoice();
      vc = h.renderOnly();
      assert.equal(vc.busy, false, 'R11-P1-02: onEstopVoice must clear busy immediately');
      assert.equal(vc.messages.length, 0, 'R11-P1-02: onEstopVoice must clear pending optimistic bubble');

      // Now the hung re-probe resolves (ignoring signal)!
      resolveSecondProbe();
      await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(sentTexts, [], 'R11-P1-02: E-Stop before re-probe settles must emit ZERO sendLingtuVoiceMessage calls');
      assert.equal(vc.busy, false);
      assert.equal(vc.messages.length, 0);

      // Verify a fresh safe submit AFTER E-Stop is not deadlocked!
      vc.onSubmit('safe check');
      await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(sentTexts, ['safe check'], 'R11-P1-02: new submit after E-Stop must succeed cleanly');
    } finally {
      h.cleanup();
    }
  }

  // 2. R11-P1-03: Robot A loads ['mem-1','mem-2'] & ['rem-1'] -> switch to Robot B ->
  //    on Robot B's VERY FIRST render (before reset effect), call memory/reminder/persona/capability mutators ->
  //    ZERO requests sent to Robot B and Robot B memoryItems/reminders stay []!
  {
    let deviceKey = 'robot-a';
    const bMutations = [];
    const aMemories = [
      { id: 'mem-1', text: 'A记忆1', room: 'user_long_term', pinned: false, updatedAt: '2026-12-14T00:00:00Z' },
      { id: 'mem-2', text: 'A记忆2', room: 'customer_knowledge', pinned: true, updatedAt: '2026-12-14T00:00:01Z' },
    ];
    const aReminders = [
      { id: 'rem-1', content: 'A提醒1', dueAt: '2026-12-14T01:00:00Z', status: 'pending', repeat: '' },
    ];
    const mockSvc = {
      ...makeBaseMockSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'xiaosuan', serviceOrigin: origin, defaultModel: null, initialStatus: null,
      }),
      fetchVoiceMemories: async () => (
        deviceKey === 'robot-a'
          ? { memories: aMemories, roomCounts: { user_long_term: 1, customer_knowledge: 1, episodic_events: 0, robot_behavior: 0 }, rollingSummary: '', workingTurnCount: 0 }
          : { memories: [], roomCounts: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 }, rollingSummary: '', workingTurnCount: 0 }
      ),
      fetchVoiceReminders: async () => (deviceKey === 'robot-a' ? aReminders : []),
      updateVoiceMemory: async ({ origin }, payload) => {
        bMutations.push(['updateVoiceMemory', origin, payload]);
        throw new Error('fail-to-trigger-rollback');
      },
      addVoiceMemory: async ({ origin }, payload) => { bMutations.push(['addVoiceMemory', origin, payload]); return { message: 'ok' }; },
      pinVoiceMemory: async ({ origin }, payload) => { bMutations.push(['pinVoiceMemory', origin, payload]); throw new Error('fail'); },
      deleteVoiceMemory: async ({ origin }, id) => { bMutations.push(['deleteVoiceMemory', origin, id]); throw new Error('fail'); },
      clearVoiceSessionMemory: async ({ origin }) => { bMutations.push(['clearVoiceSessionMemory', origin]); return { message: 'ok' }; },
      addVoiceReminder: async ({ origin }, payload) => { bMutations.push(['addVoiceReminder', origin, payload]); return { message: 'ok' }; },
      deleteVoiceReminder: async ({ origin }, id) => { bMutations.push(['deleteVoiceReminder', origin, id]); throw new Error('fail'); },
      updateXiaosuanPersona: async ({ origin }, patch) => { bMutations.push(['updateXiaosuanPersona', origin, patch]); throw new Error('fail'); },
      updateXiaosuanCapabilities: async ({ origin }, patch) => { bMutations.push(['updateXiaosuanCapabilities', origin, patch]); throw new Error('fail'); },
    };
    const h = makeStubHarness(mockSvc, () => ({
      appActive: true, connected: true,
      host: deviceKey === 'robot-a' ? '192.168.50.1' : '192.168.50.2',
      deviceSessionKey: deviceKey,
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.onRefreshMemories();
      vc.onRefreshReminders();
      await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(vc.memoryItems.map(i => i.id), ['mem-1', 'mem-2']);
      assert.deepEqual(vc.reminders.map(r => r.id), ['rem-1']);

      // Switch to Robot B -> inspect VERY FIRST render BEFORE reset useEffect runs!
      deviceKey = 'robot-b';
      vc = h.renderOnly();
      assert.equal(vc.memoryItems.length, 0, 'R11-P1-03: Robot B first render must expose empty memoryItems');
      vc.onEditMemory('mem-1', 'B-msg');
      vc.onAddMemory('B-add');
      vc.onTogglePinMemory('mem-1', true);
      vc.onDeleteMemory('mem-1');
      vc.onClearMemorySession();
      vc.onAddReminder('B提醒', '10分钟后');
      vc.onDeleteReminder('rem-1');
      vc.onSelectRole('butler');
      vc.setCapabilityEnabled('memory', false);
      h.flushEffects();
      await h.settle();
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(bMutations, [], `R11-P1-03: Robot B first-render callbacks must emit ZERO requests, got ${JSON.stringify(bMutations)}`);
      assert.equal(vc.memoryItems.length, 0, 'R11-P1-03: Robot B memoryItems must stay [] after reset');
      assert.equal(vc.reminders.length, 0, 'R11-P1-03: Robot B reminders must stay [] after reset');
    } finally {
      h.cleanup();
    }
  }

  // 3. R11-P2-04: Conversation mode idle -> synchronous setOpen(true) + onSubmit('A-msg') before panel open effect ->
  //    strictly ONE conversation created ('conv-1') and BOTH 'A-msg' and 'second' target 'conv-1'!
  //    Verify under BOTH deterministic stub harness AND real React 19.2.3!
  {
    let convCreateCount = 0;
    const sentPayloads = [];
    const mockSvc = {
      ...makeBaseMockSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'lingtu-default', initialStatus: null,
      }),
      createLingtuVoiceConversation: async () => {
        convCreateCount += 1;
        return `conv-${convCreateCount}`;
      },
      sendLingtuVoiceMessage: async (_t, payload) => {
        sentPayloads.push({ conversationId: payload.conversationId, text: payload.text });
        return { kind: 'conversation', turnId: `turn-${sentPayloads.length}`, state: 'completed' };
      },
    };
    // 3a. Stub harness (exact synchronous setOpen + onSubmit before panel open effect)
    const h = makeStubHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.3', deviceSessionKey: 'robot-conv',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      // Synchronously call setOpen(true) and onSubmit('A-msg') before re-render/effect!
      vc.setOpen(true);
      vc.onSubmit('A-msg');
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(convCreateCount, 1, `R11-P2-04 (stub): must create strictly 1 conversation, got ${convCreateCount}`);
      vc.onSubmit('second');
      await h.settle();
      vc = h.renderOnly();
      assert.equal(convCreateCount, 1, 'R11-P2-04 (stub): second submit must reuse conv-1');
      assert.deepEqual(
        sentPayloads,
        [{ conversationId: 'conv-1', text: 'A-msg' }, { conversationId: 'conv-1', text: 'second' }],
        'R11-P2-04 (stub): both messages must target the same conv-1',
      );
    } finally {
      h.cleanup();
    }

    // 3b. Real React 19.2.3 harness!
    convCreateCount = 0;
    sentPayloads.length = 0;
    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require(name) {
        if (name === 'react') return React;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const { useRobotVoiceChat } = mod.exports;
    const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {}, activeElement: null, body: null };
    const prevWindow = globalThis.window;
    globalThis.window = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
    doc.defaultView = globalThis.window;
    const container = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
    const root = createRoot(container);
    let vcReal = null;
    function ConvHarness() {
      vcReal = useRobotVoiceChat({
        appActive: true, connected: true, host: '192.168.50.4', deviceSessionKey: 'robot-conv-real',
        allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
      });
      return null;
    }
    const settleReal = async () => { for (let i = 0; i < 12; i += 1) await new Promise(r => setImmediate(r)); };
    try {
      flushSync(() => root.render(React.createElement(ConvHarness)));
      await settleReal();
      flushSync(() => {
        vcReal.setOpen(true);
        vcReal.onSubmit('A-msg');
      });
      await settleReal();
      assert.equal(convCreateCount, 1, `R11-P2-04 (React 19): must create strictly 1 conversation, got ${convCreateCount}`);
      flushSync(() => vcReal.onSubmit('second'));
      await settleReal();
      assert.equal(convCreateCount, 1, 'R11-P2-04 (React 19): second submit must reuse conv-1');
      assert.deepEqual(
        sentPayloads,
        [{ conversationId: 'conv-1', text: 'A-msg' }, { conversationId: 'conv-1', text: 'second' }],
        'R11-P2-04 (React 19): both messages must target conv-1',
      );
    } finally {
      flushSync(() => root.unmount());
      await settleReal();
      globalThis.window = prevWindow;
    }
  }
});

test('R12-P1-02 / R12-P2-02 / R12-P2-05 / R12-P2-06 / R12-P2-07: E-Stop blocks stale capability/wake/panel-init commits and preserves completed instruction messages, panel-first connecting accepts submit, defaultModel resets across devices, and delete-reminder rolls back pendingRemindersCount accurately', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const makeCaps = (voiceWalk, overrides = {}) => ({
    profile: 'companion',
    profileName: '陪伴',
    profiles: [],
    modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: voiceWalk, vision_nav: true },
    hardware: { camera: true, navigation: true, brainstem: true },
    moduleList: [
      { id: 'memory', name: '记忆', available: true, enabled: true, statusLabel: '已开' },
      { id: 'voice_walk', name: '语音控狗', available: true, enabled: voiceWalk, safetyLock: true, statusLabel: voiceWalk ? '已解锁' : '已锁定' },
    ],
    memoryAcl: { readRooms: ['user_long_term', 'customer_knowledge'], writeRooms: ['user_long_term', 'customer_knowledge'], allowVoiceWrite: true },
    overrides,
    hasOverrides: Object.keys(overrides).length > 0,
  });

  const makeBaseSvc = () => ({
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: {
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    },
    DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
    DEFAULT_LEGACY_CAPABILITIES: makeCaps(false),
    formatTimerCountdown: () => '00:00',
    formatXiaosuanEmotionLabel: () => '开心',
    formatXiaosuanLiveStateLabel: s => s,
    formatXiaosuanRoleShortName: s => s,
    formatXiaosuanVoiceShortName: s => s,
    resolveRobotVoiceOrigin: ({ host }) => (host ? `http://${host}:5050` : null),
    detectSpeechInputMode: async () => 'none',
    startSpeechInputCapture: () => ({ stop() {}, cancel() {} }),
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    probeLingtuVoiceService: async ({ origin }) => ({ mode: 'xiaosuan', serviceOrigin: origin, defaultModel: null, initialStatus: null }),
    createLingtuVoiceConversation: async () => 'conv-1',
    readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    readXiaosuanVoiceTranscript: async () => ({ messages: [], turns: [], approvals: [] }),
    fetchXiaosuanStatus: async () => ({
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    }),
    fetchXiaosuanPersona: async () => ({ roles: [], voices: [], roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算' }),
    readXiaosuanCapabilities: async () => makeCaps(false),
    fetchVoiceMemories: async () => ({
      memories: [], roomCounts: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
      rollingSummary: '', workingTurnCount: 0,
    }),
    fetchVoiceReminders: async () => [],
    getTimers: async () => null,
    mergeCapabilitiesSnapshot: (_prev, next) => next,
    cancelLingtuVoiceTurn: async () => ({}),
    decideLingtuVoiceApproval: async () => ({ ok: true }),
    wakeXiaosuanVoice: async () => ({ message: '已唤醒', status: { liveState: 'listening' } }),
    stopXiaosuanVoice: async () => ({ message: '已停' }),
    triggerXiaosuanEstop: async () => ({ capabilities: makeCaps(false) }),
    triggerLingtuMotionStop: async () => true,
    setXiaosuanQuietMode: async () => ({ enabled: false, volume: null, message: '' }),
    setXiaosuanVolume: async () => ({ volume: 65, message: '' }),
    fetchXiaosuanSoundConfig: async () => ({ safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }),
    updateXiaosuanSoundConfig: async () => ({ config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }, message: '' }),
    playXiaosuanEarcon: async () => ({ ok: true, message: '' }),
    updateXiaosuanPersona: async () => ({ roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: '' }),
    addVoiceMemory: async () => ({ message: 'ok' }),
    updateVoiceMemory: async () => ({ message: 'ok' }),
    deleteVoiceMemory: async () => ({ message: 'ok' }),
    pinVoiceMemory: async () => ({ message: 'ok' }),
    clearVoiceSessionMemory: async () => ({ message: 'ok' }),
    addVoiceReminder: async () => ({ message: 'ok' }),
    snoozeVoiceReminder: async () => ({ message: 'ok' }),
    deleteVoiceReminder: async () => ({ message: 'ok' }),
    sendBroadcast: async () => ({ message: 'ok' }),
    runBriefing: async () => ({ message: 'ok' }),
    startTimer: async () => ({ timer: null, message: 'ok' }),
    pauseTimer: async () => ({ timer: null, message: 'ok' }),
    resumeTimer: async () => ({ timer: null, message: 'ok' }),
    cancelTimer: async () => ({ message: '' }),
    updateXiaosuanCapabilities: async () => ({ capabilities: makeCaps(false), message: '' }),
    sendLingtuVoiceMessage: async () => ({ kind: 'instruction', replyText: 'ok', boardSpoke: true }),
  });

  const makeHarness = (mockSvc, getProps) => {
    const slots = []; const effects = []; const pendingEffects = [];
    let cursor = 0;
    const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
    const reactStub = {
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
        return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
      },
      useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
      useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
      useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
      useEffect(eff, d) {
        const i = cursor++;
        if (changed(slots[i]?.deps, d)) {
          pendingEffects.push(() => {
            slots[i]?.cleanup?.();
            slots[i] = { cleanup: eff(), deps: d };
            effects[i] = slots[i];
          });
        }
      },
    };
    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const renderOnly = () => { cursor = 0; return mod.exports.useRobotVoiceChat(getProps()); };
    const flushEffects = () => { while (pendingEffects.length) pendingEffects.shift()(); };
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    const cleanup = () => { for (const eff of effects) eff?.cleanup?.(); };
    return { renderOnly, flushEffects, settle, cleanup };
  };

  // 1. R12-P1-02: E-Stop invalidates in-flight capability resolve, capability failure rollback, wake resolve, and panel-owned transcript!
  for (const scenario of ['cap-resolve', 'cap-rollback', 'wake-resolve', 'panel-transcript']) {
    let settlePending = null;
    let initialCaps = scenario === 'cap-rollback' ? makeCaps(true, { voice_walk: true }) : makeCaps(false);
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'xiaosuan',
        serviceOrigin: origin,
        defaultModel: null,
        initialStatus: scenario === 'panel-transcript' ? null : {
          ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
          role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
          soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
          capabilities: initialCaps,
        },
      }),
      readXiaosuanCapabilities: async () => initialCaps,
      updateXiaosuanCapabilities: async () => new Promise((res, rej) => {
        settlePending = () => {
          if (scenario === 'cap-rollback') rej(new Error('network'));
          else res({ capabilities: makeCaps(true, { voice_walk: true }), message: '已解锁' });
        };
      }),
      wakeXiaosuanVoice: async () => new Promise(res => {
        settlePending = () => res({
          message: '已唤醒',
          status: {
            ok: true, liveState: 'listening', emotion: 'neutral', activeMove: { active: true, label: '前进' },
            quietMode: false, volume: 65, role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
            soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
            capabilities: makeCaps(true, { voice_walk: true }),
          },
        });
      }),
      readXiaosuanVoiceTranscript: async () => {
        if (scenario === 'panel-transcript') {
          return new Promise(res => {
            settlePending = () => res({
              messages: [], turns: [], approvals: [],
              status: {
                ok: true, liveState: 'speaking', emotion: 'neutral', activeMove: { active: true, label: '前进' },
                quietMode: false, volume: 65, role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
                soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
                capabilities: makeCaps(true, { voice_walk: true }),
              },
            });
          });
        }
        return { messages: [], turns: [], approvals: [] };
      },
      triggerXiaosuanEstop: async () => ({ capabilities: makeCaps(false) }),
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.1', deviceSessionKey: `robot-${scenario}`,
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly();
      if (scenario === 'panel-transcript') {
        // Open immediately so panel-owned ensureConnected owns the probe + transcript fetch (skipping closed auto-probe).
        vc.setOpen(true);
        vc = h.renderOnly(); h.flushEffects(); await h.settle();
        vc = h.renderOnly();
      } else {
        h.flushEffects(); await h.settle();
        vc = h.renderOnly();
        vc.setOpen(true);
        vc = h.renderOnly(); h.flushEffects(); await h.settle();
        vc = h.renderOnly();
        if (scenario === 'cap-resolve') vc.setCapabilityEnabled('voice_walk', true);
        else if (scenario === 'cap-rollback') vc.setCapabilityEnabled('memory', false);
        else if (scenario === 'wake-resolve') vc.onWakeDog();
        vc = h.renderOnly();
      }
      assert.equal(typeof settlePending, 'function', `R12-P1-02 (${scenario}): pending request must be in flight`);
      vc.onEstopVoice();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, false, `R12-P1-02 (${scenario}): E-Stop must lock voice_walk`);

      // Now let the pre-E-Stop request settle (ignoring AbortSignal)!
      settlePending();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, false, `R12-P1-02 (${scenario}): stale pre-E-Stop callback MUST NOT re-enable voice_walk`);
      assert.equal(vc.activeMove, null, `R12-P1-02 (${scenario}): stale pre-E-Stop callback MUST NOT restore activeMove`);
    } finally {
      h.cleanup();
    }
  }

  // 2. R12-P2-02: Panel opens first -> hangs in createLingtuVoiceConversation (phase==='connecting') ->
  //    user submits 'before' while connecting -> joins existing connect -> sends 'before' and 'after' on single conv-1!
  //    Also verify E-Stop while waiting on panel-first connect aborts and sends 0 messages!
  for (const estopDuringWait of [false, true]) {
    let createCalls = 0;
    let resolveCreate = null;
    const sent = [];
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'model-x', initialStatus: null,
      }),
      createLingtuVoiceConversation: async () => {
        createCalls += 1;
        return new Promise(res => { resolveCreate = () => res(`conv-${createCalls}`); });
      },
      sendLingtuVoiceMessage: async (_t, payload) => {
        sent.push({ conv: payload.conversationId, text: payload.text, model: payload.model });
        return { kind: 'conversation', turnId: `t-${sent.length}`, state: 'completed' };
      },
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.7', deviceSessionKey: `robot-pf-${estopDuringWait}`,
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.phase, 'connecting');
      assert.equal(typeof resolveCreate, 'function');

      // Submit while panel-owned connect is in-flight!
      vc.onSubmit('before');
      vc = h.renderOnly();
      if (estopDuringWait) {
        vc.onEstopVoice();
        vc = h.renderOnly();
        resolveCreate();
        await h.settle();
        vc = h.renderOnly();
        assert.deepEqual(sent, [], 'R12-P2-02 (E-Stop): E-Stop while joining panel connect must emit ZERO messages');
      } else {
        resolveCreate();
        await h.settle();
        vc = h.renderOnly(); h.flushEffects(); await h.settle();
        vc = h.renderOnly();
        vc.onSubmit('after');
        await h.settle();
        vc = h.renderOnly();
        assert.equal(createCalls, 1, 'R12-P2-02: panel-first join must create strictly 1 conversation');
        assert.deepEqual(
          sent,
          [{ conv: 'conv-1', text: 'before', model: 'model-x' }, { conv: 'conv-1', text: 'after', model: 'model-x' }],
          'R12-P2-02: message submitted while panel is connecting must NOT be dropped',
        );
      }
    } finally {
      h.cleanup();
    }
  }

  // 3. R12-P2-05: Switch Robot A (A-default) -> Robot B (initial probe fails, submit re-probes returning B-default) ->
  //    BOTH first and second messages on Robot B MUST send model:'B-default' (NEVER 'A-default')!
  {
    let dev = 'robot-a';
    let bProbes = 0;
    const sentB = [];
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => {
        if (dev === 'robot-a') {
          return { mode: 'conversation', serviceOrigin: origin, defaultModel: 'A-default', initialStatus: null };
        }
        bProbes += 1;
        if (bProbes === 1) throw new Error('offline');
        return { mode: 'conversation', serviceOrigin: origin, defaultModel: 'B-default', initialStatus: null };
      },
      createLingtuVoiceConversation: async () => (dev === 'robot-a' ? 'A-conv' : 'B-conv'),
      sendLingtuVoiceMessage: async (_t, payload) => {
        if (dev === 'robot-b') sentB.push({ conv: payload.conversationId, text: payload.text, model: payload.model });
        return { kind: 'conversation', turnId: `t-${sentB.length}`, state: 'completed' };
      },
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true,
      host: dev === 'robot-a' ? '192.168.50.1' : '192.168.50.2',
      deviceSessionKey: dev,
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.phase, 'ready');

      dev = 'robot-b';
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.phase, 'unavailable');

      vc.onSubmit('first-B');
      await h.settle();
      vc = h.renderOnly();
      vc.onSubmit('second-B');
      await h.settle();
      assert.deepEqual(
        sentB,
        [
          { conv: 'B-conv', text: 'first-B', model: 'B-default' },
          { conv: 'B-conv', text: 'second-B', model: 'B-default' },
        ],
        'R12-P2-05: first submit after switching to Robot B must use B-default, never stale A-default',
      );
    } finally {
      h.cleanup();
    }
  }

  // 4. R12-P2-06: E-Stop in instruction mode preserves completed user+assistant messages while removing in-flight optimistic bubble!
  {
    let sendIdx = 0;
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'instruction', serviceOrigin: origin, defaultModel: 'inst-m', initialStatus: null,
      }),
      sendLingtuVoiceMessage: async () => {
        sendIdx += 1;
        if (sendIdx === 1) return { kind: 'instruction', replyText: '好的', boardSpoke: true };
        return new Promise(() => {}); // 2nd send stays in-flight
      },
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.8', deviceSessionKey: 'robot-inst',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();

      vc.onSubmit('你好');
      await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(Array.from(vc.messages, m => m.role), ['user', 'assistant']);

      // Start an unconfirmed 2nd send, then press E-Stop!
      vc.onSubmit('往前走');
      vc = h.renderOnly();
      assert.deepEqual(Array.from(vc.messages, m => m.role), ['user', 'assistant', 'user']);
      vc.onEstopVoice();
      vc = h.renderOnly();
      assert.deepEqual(
        Array.from(vc.messages, m => [m.role, m.text]),
        [['user', '你好'], ['assistant', '好的']],
        'R12-P2-06: E-Stop must remove only unconfirmed in-flight message and preserve completed user+assistant history',
      );
    } finally {
      h.cleanup();
    }
  }

  // 5. R12-P2-07: Deleting a done reminder does NOT decrement pendingRemindersCount, and failed delete of a pending reminder
  //    rolls back BOTH reminders list AND pendingRemindersCount!
  {
    let failDelete = false;
    const mockSvc = {
      ...makeBaseSvc(),
      fetchVoiceReminders: async () => [
        { id: 'rem-pending', content: '待办', dueAt: '2026-12-14T01:00:00Z', status: 'pending', repeat: '' },
        { id: 'rem-done', content: '已完成', dueAt: '2026-12-14T00:30:00Z', status: 'done', repeat: '' },
      ],
      deleteVoiceReminder: async () => {
        if (failDelete) throw new Error('offline');
        return { message: '已删除' };
      },
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.9', deviceSessionKey: 'robot-rem',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.onRefreshReminders();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.reminders.length, 2);
      assert.equal(vc.pendingRemindersCount, 1);

      // Delete completed ('done') reminder -> pendingRemindersCount MUST stay 1!
      failDelete = true;
      vc.onDeleteReminder('rem-done');
      vc = h.renderOnly();
      assert.equal(vc.pendingRemindersCount, 1, 'R12-P2-07: deleting a done reminder must NOT decrement pendingRemindersCount');
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.reminders.length, 2);
      assert.equal(vc.pendingRemindersCount, 1);

      // Delete 'pending' reminder -> optimistically drops to 0 -> fails -> MUST roll back list AND pendingRemindersCount to 1!
      vc.onDeleteReminder('rem-pending');
      vc = h.renderOnly();
      assert.equal(vc.pendingRemindersCount, 0);
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.reminders.length, 2, 'R12-P2-07: failed delete must restore reminders list');
      assert.equal(vc.pendingRemindersCount, 1, 'R12-P2-07: failed delete must restore pendingRemindersCount to 1');
    } finally {
      h.cleanup();
    }
  }
});

test('R13-P2-07 / R13-P2-08 / R13-P2-09 / R13-P2-10: stale wake never resurrects voice_walk, E-Stop blocks stale approval TTS/snapshot, optimistic seq & queued turn survive history/empty GET, and ControlVoiceChatPanel canSubmit tracks joinable connect', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
  const panelSrc = await readFile(new URL('../src/components/ControlVoiceChatPanel.tsx', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const panelCompiled = ts.transpileModule(panelSrc, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const makeCaps = (walkEnabled) => ({
    profile: 'companion', profileName: '陪伴', profiles: [],
    modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: walkEnabled, vision_nav: true },
    hardware: { camera: true, navigation: true, brainstem: true },
    moduleList: [
      { id: 'robot_control', label: '控狗', available: true, enabled: true, safetyLock: false, statusLabel: '已开' },
      { id: 'voice_walk', label: '语音走动', available: true, enabled: walkEnabled, safetyLock: true, statusLabel: walkEnabled ? '已解锁' : '已锁定' },
    ],
    memoryAcl: { readRooms: ['user_long_term'], writeRooms: ['user_long_term'], allowVoiceWrite: true },
    overrides: walkEnabled ? { voice_walk: true } : {},
    hasOverrides: walkEnabled,
  });

  const makeBaseSvc = () => ({
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: {
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴', capabilities: null,
    },
    DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
    DEFAULT_LEGACY_CAPABILITIES: makeCaps(false),
    formatTimerCountdown: () => '00:00',
    formatXiaosuanEmotionLabel: () => '开心',
    formatXiaosuanLiveStateLabel: s => s,
    formatXiaosuanRoleShortName: s => s,
    formatXiaosuanVoiceShortName: s => s,
    resolveRobotVoiceOrigin: ({ host }) => (host ? `http://${host}:5050` : null),
    detectSpeechInputMode: async () => 'none',
    startSpeechInputCapture: () => ({ stop() {}, cancel() {} }),
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    probeLingtuVoiceService: async ({ origin }) => ({
      mode: 'xiaosuan', serviceOrigin: origin, defaultModel: 'xs',
      initialStatus: {
        ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
        role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
        soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
        capabilities: makeCaps(true),
      },
    }),
    createLingtuVoiceConversation: async () => 'conv-1',
    readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    readXiaosuanVoiceTranscript: async () => ({ messages: [], turns: [], approvals: [] }),
    fetchXiaosuanStatus: async () => ({
      ok: true, liveState: 'idle', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
      role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
      soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
      capabilities: makeCaps(false),
    }),
    fetchXiaosuanPersona: async () => ({ roles: [], voices: [], roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算' }),
    readXiaosuanCapabilities: async () => makeCaps(true),
    fetchVoiceMemories: async () => ({
      memories: [], roomCounts: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
      rollingSummary: '', workingTurnCount: 0,
    }),
    fetchVoiceReminders: async () => [],
    getTimers: async () => null,
    mergeCapabilitiesSnapshot: (_prev, next) => next,
    cancelLingtuVoiceTurn: async () => ({}),
    decideLingtuVoiceApproval: async () => ({ ok: true }),
    wakeXiaosuanVoice: async () => ({ message: '已唤醒', status: { liveState: 'listening', capabilities: makeCaps(true) } }),
    stopXiaosuanVoice: async () => ({ message: '已停' }),
    triggerXiaosuanEstop: async () => ({}),
    triggerLingtuMotionStop: async () => true,
    setXiaosuanQuietMode: async () => ({ enabled: false, volume: null, message: '' }),
    setXiaosuanVolume: async () => ({ volume: 65, message: '' }),
    fetchXiaosuanSoundConfig: async () => ({ safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }),
    updateXiaosuanSoundConfig: async () => ({ config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }, message: '' }),
    playXiaosuanEarcon: async () => ({ ok: true, message: '' }),
    updateXiaosuanPersona: async () => ({ roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: '' }),
    addVoiceMemory: async () => ({ message: 'ok' }),
    updateVoiceMemory: async () => ({ message: 'ok' }),
    deleteVoiceMemory: async () => ({ message: 'ok' }),
    pinVoiceMemory: async () => ({ message: 'ok' }),
    clearVoiceSessionMemory: async () => ({ message: 'ok' }),
    addVoiceReminder: async () => ({ message: 'ok' }),
    snoozeVoiceReminder: async () => ({ message: 'ok' }),
    deleteVoiceReminder: async () => ({ message: 'ok' }),
    sendBroadcast: async () => ({ message: 'ok' }),
    runBriefing: async () => ({ message: 'ok' }),
    startTimer: async () => ({ timer: null, message: 'ok' }),
    pauseTimer: async () => ({ timer: null, message: 'ok' }),
    resumeTimer: async () => ({ timer: null, message: 'ok' }),
    cancelTimer: async () => ({ message: '' }),
    updateXiaosuanCapabilities: async () => ({ capabilities: makeCaps(false), message: '已锁定' }),
    sendLingtuVoiceMessage: async () => ({ kind: 'instruction', replyText: 'ok', boardSpoke: true }),
  });

  const makeHarness = (mockSvc, getProps) => {
    const slots = []; const effects = []; const pendingEffects = [];
    let cursor = 0;
    const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
    const reactStub = {
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
        return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
      },
      useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
      useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
      useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
      useEffect(eff, d) {
        const i = cursor++;
        if (changed(slots[i]?.deps, d)) {
          pendingEffects.push(() => {
            slots[i]?.cleanup?.();
            slots[i] = { cleanup: eff(), deps: d };
            effects[i] = slots[i];
          });
        }
      },
    };
    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date, setTimeout, clearTimeout, setInterval, clearInterval,
      require(name) {
        if (name === 'react') return reactStub;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const renderOnly = () => { cursor = 0; return mod.exports.useRobotVoiceChat(getProps()); };
    const flushEffects = () => { while (pendingEffects.length) pendingEffects.shift()(); };
    const settle = async () => { for (let i = 0; i < 14; i += 1) await Promise.resolve(); };
    const cleanup = () => { for (const eff of effects) eff?.cleanup?.(); };
    return { renderOnly, flushEffects, settle, cleanup };
  };

  // 1. R13-P2-07: In-flight wakeXiaosuanVoice returning stale voice_walk:true MUST NOT overwrite newer setCapabilityEnabled('voice_walk', false)!
  {
    let resolveWake = null;
    const mockSvc = {
      ...makeBaseSvc(),
      wakeXiaosuanVoice: () => new Promise(resolve => {
        resolveWake = () => resolve({
          message: '已唤醒',
          status: {
            ok: true, liveState: 'listening', emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
            role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
            soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
            capabilities: makeCaps(true),
          },
        });
      }),
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.31', deviceSessionKey: 'robot-wake',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, true);

      vc.onWakeDog();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, true);
      assert.equal(typeof resolveWake, 'function');

      // While wake is in flight, user locks voice_walk to false!
      vc.setCapabilityEnabled('voice_walk', false);
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, false);

      // Now stale wake response arrives with voice_walk:true -> MUST NOT re-enable voice_walk!
      resolveWake();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, false, 'R13-P2-07: stale wake status must NOT resurrect voice_walk:true');
      assert.equal(vc.hardwareBusy, false);
    } finally {
      h.cleanup();
    }
  }

  // 2. R13-P2-08: In-flight onDecideApproval post-approval GET resolving AFTER onEstopVoice MUST emit 0 TTS calls and MUST NOT write stale reply!
  {
    let resolveApprovalRead = null;
    const spoken = [];
    let convReadCount = 0;
    const mockSvc = {
      ...makeBaseSvc(),
      speakRobotVoiceReply: (txt) => spoken.push(txt),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm1', initialStatus: null,
      }),
      readLingtuVoiceConversation: async () => {
        convReadCount += 1;
        if (convReadCount === 1) {
          return {
            messages: [{ id: 'm1', seq: 1, role: 'user', text: '去客厅', turnId: 't1' }],
            turns: [{ turnId: 't1', state: 'awaiting_approval', messageId: 'm1' }],
            approvals: [{ approvalId: 'ap-1', turnId: 't1', state: 'pending', summaryText: '移动到客厅' }],
          };
        }
        return await new Promise(resolve => {
          resolveApprovalRead = () => resolve({
            messages: [
              { id: 'm1', seq: 1, role: 'user', text: '去客厅', turnId: 't1' },
              { id: 'm2', seq: 2, role: 'assistant', text: 'stale-post-estop-reply', turnId: 't1' },
            ],
            turns: [{ turnId: 't1', state: 'completed', messageId: 'm1' }],
            approvals: [],
          });
        });
      },
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.32', deviceSessionKey: 'robot-ap',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: true, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.pendingApprovals.length, 1);

      vc.onDecideApproval('ap-1', true);
      await h.settle();
      assert.equal(typeof resolveApprovalRead, 'function');

      // Press E-Stop before the post-approval snapshot resolves!
      vc.onEstopVoice();
      vc = h.renderOnly();
      assert.equal(vc.approvalBusyId, null);

      resolveApprovalRead();
      await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(spoken, [], 'R13-P2-08: post-approval snapshot resolving after E-Stop must emit 0 TTS calls');
      assert.equal(
        Array.from(vc.messages).some(m => m.text === 'stale-post-estop-reply'),
        false,
        'R13-P2-08: post-approval snapshot resolving after E-Stop must NOT write stale assistant reply',
      );
    } finally {
      h.cleanup();
    }
  }

  // 3a. R13-P2-09 (a): Initial history containing identical text 'again' arriving while new 'again' awaits connect MUST NOT eat new 'again'!
  {
    let resolveInitialTranscript = null;
    const mockSvc = {
      ...makeBaseSvc(),
      readXiaosuanVoiceTranscript: ({ signal }) => {
        if (!resolveInitialTranscript) {
          return new Promise((resolve, reject) => {
            if (signal?.aborted) { reject(new Error('aborted')); return; }
            resolveInitialTranscript = () => resolve({
              messages: [{ id: 'old-1', seq: 1, role: 'user', text: 'again', turnId: 't-old', source: 'app' }],
              turns: [], approvals: [],
            });
          });
        }
        return Promise.resolve({
          messages: [{ id: 'old-1', seq: 1, role: 'user', text: 'again', turnId: 't-old', source: 'app' }],
          turns: [], approvals: [],
        });
      },
      sendLingtuVoiceMessage: async () => ({
        kind: 'instruction', turnId: 't-new', replyText: 'new-reply', boardSpoke: true,
      }),
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.33', deviceSessionKey: 'robot-dup',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      assert.equal(typeof resolveInitialTranscript, 'function');

      // Submit duplicate text 'again' while initial history read is still in-flight!
      vc.onSubmit('again');
      vc = h.renderOnly();
      resolveInitialTranscript();
      await h.settle();
      vc = h.renderOnly();
      const userAgains = Array.from(vc.messages).filter(m => m.role === 'user' && m.text === 'again');
      assert.equal(userAgains.length, 2, 'R13-P2-09 (a): old initial-history "again" MUST NOT swallow newly submitted "again"');
      assert.equal(Array.from(vc.messages).some(m => m.role === 'assistant' && m.text === 'new-reply'), true);
    } finally {
      h.cleanup();
    }
  }

  // 3b. R13-P2-09 (b): Accepted conversation turn { turnId:'t-q', state:'queued' } followed by lagging empty GET MUST keep user msg, busy:true, activeTurnId:'t-q'!
  {
    let resolveCreateQ = null;
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm-q', initialStatus: null,
      }),
      createLingtuVoiceConversation: () => new Promise(resolve => { resolveCreateQ = () => resolve('conv-q'); }),
      sendLingtuVoiceMessage: async () => ({ kind: 'conversation', turnId: 't-q', state: 'queued' }),
      readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.34', deviceSessionKey: 'robot-q',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.phase, 'connecting');
      vc.onSubmit('q-msg');
      resolveCreateQ();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(Array.from(vc.messages).some(m => m.role === 'user' && m.text === 'q-msg'), true, 'R13-P2-09 (b): user msg must survive lagging empty GET');
      assert.equal(vc.busy, true, 'R13-P2-09 (b): queued turn must keep busy === true after empty GET');
      assert.equal(vc.activeTurnId, 't-q', 'R13-P2-09 (b): queued turn must keep activeTurnId === "t-q" after empty GET');
    } finally {
      h.cleanup();
    }
  }

  // 4. R13-P2-10: Real ControlVoiceChatPanel + useRobotVoiceChat enables send & onSubmitEditing while joining initial connect,
  //    and disables send while onResetConversation() is creating a fresh conversation!
  {
    let resolveCreatePanel = null;
    let createCount = 0;
    const panelSent = [];
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm-p', initialStatus: null,
      }),
      createLingtuVoiceConversation: () => new Promise(resolve => {
        createCount += 1;
        const id = `conv-p-${createCount}`;
        resolveCreatePanel = () => resolve(id);
      }),
      sendLingtuVoiceMessage: async (_t, payload) => {
        panelSent.push(payload.text);
        return { kind: 'conversation', turnId: `t-p-${panelSent.length}`, state: 'completed' };
      },
    };
    const h = makeHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.35', deviceSessionKey: 'robot-panel',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    const rnHost = {
      Image: 'Image', Pressable: 'Pressable', ScrollView: 'ScrollView',
      TextInput: 'TextInput', View: 'View', Platform: { OS: 'ios' }, StyleSheet: { create: v => v },
    };
    const panelMod = { exports: {} };
    vm.runInNewContext(panelCompiled, {
      module: panelMod, exports: panelMod.exports,
      require(name) {
        if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
        if (name === 'react-native') return rnHost;
        if (name === '@expo/vector-icons') return { Ionicons: 'Ionicons' };
        if (name === './AppText') return { Text: 'Text', TextInput: 'TextInput' };
        throw new Error(`Unexpected panel dep: ${name}`);
      },
    });
    const collectNodes = (controller) => {
      const tree = panelMod.exports.ControlVoiceChatPanel({
        controller, onClose: () => controller.setOpen(false), maxHeight: 240, surfaceTone: 'dark',
      });
      const out = [];
      const walk = node => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) { node.forEach(walk); return; }
        out.push(node);
        if (node.props?.children) walk(node.props.children);
      };
      walk(tree);
      return out;
    };
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.phase, 'connecting');

      vc.setDraft('hello-connecting');
      vc = h.renderOnly();
      assert.equal(vc.canSubmit, true, 'R13-P2-10: canSubmit must be true while joining initial connect');
      let panelNodes = collectNodes(vc);
      let sendBtn = panelNodes.find(n => n.props?.testID === 'control-voice-send-btn');
      let textInput = panelNodes.find(n => n.props?.testID === 'control-voice-input');
      assert.ok(sendBtn && textInput);
      assert.equal(sendBtn.props.disabled, false, 'R13-P2-10: Send button must be enabled while joining initial connect');

      // Submit via TextInput onSubmitEditing while connecting!
      textInput.props.onSubmitEditing();
      resolveCreatePanel();
      await h.settle();
      vc = h.renderOnly();
      assert.deepEqual(panelSent, ['hello-connecting'], 'R13-P2-10: submitting while joining connect must dispatch message');

      // Now reset conversation -> connecting with resettingConversationRef === true -> canSubmit MUST be false!
      vc.onResetConversation();
      vc = h.renderOnly();
      vc.setDraft('during-reset');
      vc = h.renderOnly();
      assert.equal(vc.phase, 'connecting');
      assert.equal(vc.canSubmit, false, 'R13-P2-10: canSubmit must be false during onResetConversation');
      panelNodes = collectNodes(vc);
      sendBtn = panelNodes.find(n => n.props?.testID === 'control-voice-send-btn');
      textInput = panelNodes.find(n => n.props?.testID === 'control-voice-input');
      assert.equal(sendBtn.props.disabled, true, 'R13-P2-10: Send button must stay disabled during onResetConversation');
      textInput.props.onSubmitEditing();
      await h.settle();
      assert.deepEqual(panelSent, ['hello-connecting'], 'R13-P2-10: submitting during reset must emit 0 sends');
    } finally {
      h.cleanup();
    }
  }
});

test('R14-P2-05..10: reverse-order capability lock vs wake/broadcast, post-E-Stop poll TTS suppression, reset hardwareBusy release, out-of-order submit GET vs newer poll, post-accept GET timeout, and unified speech onFinal active-turn gate', async () => {
  const vm = await import('node:vm');
  const ts = (await import('typescript')).default;
  const hookSrc = await readFile(new URL('../src/features/control/useRobotVoiceChat.ts', import.meta.url), 'utf8');
  const hookCompiled = ts.transpileModule(hookSrc, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const makeCaps = (walkEnabled) => ({
    profile: 'companion', profileName: '陪伴', profiles: [],
    modules: { chat: true, memory: true, info_reminders: true, robot_control: true, voice_walk: walkEnabled, vision_nav: true },
    hardware: { camera: true, navigation: true, brainstem: true },
    moduleList: [
      { id: 'robot_control', label: '控狗', available: true, enabled: true, safetyLock: false, statusLabel: '已开' },
      { id: 'voice_walk', label: '语音走动', available: true, enabled: walkEnabled, safetyLock: true, statusLabel: walkEnabled ? '已解锁' : '已锁定' },
    ],
    memoryAcl: { readRooms: ['user_long_term'], writeRooms: ['user_long_term'], allowVoiceWrite: true },
    overrides: walkEnabled ? { voice_walk: true } : {},
    hasOverrides: walkEnabled,
  });

  const makeStatus = (walkEnabled, liveState = 'idle') => ({
    ok: true, liveState, emotion: 'neutral', activeMove: null, quietMode: false, volume: 65,
    role: 'xiaosuan', roleName: '小算', voice: 'xiaosuan', voiceName: '小算',
    soundConfig: null, pendingReminders: 0, activeTimer: null, profile: 'companion', profileName: '陪伴',
    capabilities: makeCaps(walkEnabled),
  });

  const makeBaseSvc = () => ({
    LingtuVoiceChatError: class extends Error {},
    DEFAULT_XIAOSUAN_STATUS: makeStatus(false),
    DEFAULT_XIAOSUAN_ROLES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_VOICES: [{ id: 'xiaosuan', name: '小算', shortName: '小算' }],
    DEFAULT_XIAOSUAN_SOUND_CONFIG: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false },
    EMPTY_VOICE_MEMORY_ROOM_COUNTS: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
    DEFAULT_LEGACY_CAPABILITIES: makeCaps(false),
    formatTimerCountdown: () => '00:00',
    formatXiaosuanEmotionLabel: () => '开心',
    formatXiaosuanLiveStateLabel: s => s,
    formatXiaosuanRoleShortName: s => s,
    formatXiaosuanVoiceShortName: s => s,
    resolveRobotVoiceOrigin: ({ host }) => (host ? `http://${host}:5050` : null),
    detectSpeechInputMode: async () => 'none',
    startSpeechInputCapture: () => ({ stop() {}, cancel() {} }),
    speakRobotVoiceReply: () => {},
    stopRobotVoiceReply: () => {},
    probeLingtuVoiceService: async ({ origin }) => ({
      mode: 'xiaosuan', serviceOrigin: origin, defaultModel: 'xs',
      initialStatus: makeStatus(true),
    }),
    createLingtuVoiceConversation: async () => 'conv-1',
    readLingtuVoiceConversation: async () => ({ messages: [], turns: [], approvals: [] }),
    readXiaosuanVoiceTranscript: async () => ({ messages: [], turns: [], approvals: [] }),
    fetchXiaosuanStatus: async () => makeStatus(false),
    fetchXiaosuanPersona: async () => ({ roles: [], voices: [], roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算' }),
    readXiaosuanCapabilities: async () => makeCaps(true),
    fetchVoiceMemories: async () => ({
      memories: [], roomCounts: { user_long_term: 0, customer_knowledge: 0, episodic_events: 0, robot_behavior: 0 },
      rollingSummary: '', workingTurnCount: 0,
    }),
    fetchVoiceReminders: async () => [],
    getTimers: async () => null,
    mergeCapabilitiesSnapshot: (_prev, next) => next,
    cancelLingtuVoiceTurn: async () => ({}),
    decideLingtuVoiceApproval: async () => ({ ok: true }),
    wakeXiaosuanVoice: async () => ({ message: '已唤醒', status: makeStatus(true, 'listening') }),
    stopXiaosuanVoice: async () => ({ message: '已停' }),
    triggerXiaosuanEstop: async () => ({}),
    triggerLingtuMotionStop: async () => true,
    setXiaosuanQuietMode: async () => ({ enabled: false, volume: null, message: '' }),
    setXiaosuanVolume: async () => ({ volume: 65, message: '' }),
    fetchXiaosuanSoundConfig: async () => ({ safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }),
    updateXiaosuanSoundConfig: async () => ({ config: { safetyAlerts: true, voiceCues: true, motionNavMode: 'off', obstacleChimes: false, thinkingCues: false }, message: '' }),
    playXiaosuanEarcon: async () => ({ ok: true, message: '' }),
    updateXiaosuanPersona: async () => ({ roleId: 'xiaosuan', roleName: '小算', voiceId: 'xiaosuan', voiceName: '小算', message: '' }),
    addVoiceMemory: async () => ({ message: 'ok' }),
    updateVoiceMemory: async () => ({ message: 'ok' }),
    deleteVoiceMemory: async () => ({ message: 'ok' }),
    pinVoiceMemory: async () => ({ message: 'ok' }),
    clearVoiceSessionMemory: async () => ({ message: 'ok' }),
    addVoiceReminder: async () => ({ message: 'ok' }),
    snoozeVoiceReminder: async () => ({ message: 'ok' }),
    deleteVoiceReminder: async () => ({ message: 'ok' }),
    sendBroadcast: async () => ({ message: 'ok' }),
    runBriefing: async () => ({ message: 'ok' }),
    startTimer: async () => ({ timer: null, message: 'ok' }),
    pauseTimer: async () => ({ timer: null, message: 'ok' }),
    resumeTimer: async () => ({ timer: null, message: 'ok' }),
    cancelTimer: async () => ({ message: '' }),
    updateXiaosuanCapabilities: async () => ({ capabilities: makeCaps(false), message: '已锁定' }),
    sendLingtuVoiceMessage: async () => ({ kind: 'instruction', replyText: 'ok', boardSpoke: true }),
  });

  const makeTimedHarness = (mockSvc, getProps) => {
    const slots = []; const effects = []; const pendingEffects = [];
    const timers = new Map();
    let cursor = 0, nowMs = 1_000, nextId = 1;
    const changed = (p, n) => !p || !n || p.length !== n.length || n.some((v, i) => !Object.is(v, p[i]));
    const reactStub = {
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
        return [slots[i], v => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }];
      },
      useRef(init) { const i = cursor++; return slots[i] ??= { current: init }; },
      useMemo(f, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: f() }; return slots[i].value; },
      useCallback(cb, d) { const i = cursor++; if (changed(slots[i]?.deps, d)) slots[i] = { deps: d, value: cb }; return slots[i].value; },
      useEffect(eff, d) {
        const i = cursor++;
        if (changed(slots[i]?.deps, d)) {
          pendingEffects.push(() => {
            slots[i]?.cleanup?.();
            slots[i] = { cleanup: eff(), deps: d };
            effects[i] = slots[i];
          });
        }
      },
    };
    const mod = { exports: {} };
    vm.runInNewContext(hookCompiled, {
      module: mod, exports: mod.exports, AbortController, Date,
      setTimeout: (fn, ms = 0) => { const id = nextId++; timers.set(id, { fn, due: nowMs + ms }); return id; },
      clearTimeout: id => { timers.delete(id); },
      setInterval: () => 1,
      clearInterval: () => {},
      require(name) {
        if (name === 'react') return reactStub;
        if (name === '../../services/lingtuVoiceChat') return mockSvc;
        throw new Error(`Unexpected dep: ${name}`);
      },
    });
    const renderOnly = () => { cursor = 0; return mod.exports.useRobotVoiceChat(getProps()); };
    const flushEffects = () => { while (pendingEffects.length) pendingEffects.shift()(); };
    const settle = async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve(); };
    const advanceTimers = ms => {
      nowMs += ms;
      for (const [id, t] of [...timers.entries()]) {
        if (t.due <= nowMs) { timers.delete(id); t.fn(); }
      }
    };
    const cleanup = () => { for (const eff of effects) eff?.cleanup?.(); timers.clear(); };
    return { renderOnly, flushEffects, settle, advanceTimers, cleanup };
  };

  // 1. R14-P2-05: Reverse order (start capability lock -> start wake & broadcast while lock is pending ->
  //    lock succeeds FIRST -> late wake & broadcast transcript return stale voice_walk:true) MUST keep voice_walk:false!
  {
    let resolveCapLock = null;
    let resolveWake = null;
    let resolveBcastTranscript = null;
    let transcriptCalls = 0;
    const mockSvc = {
      ...makeBaseSvc(),
      updateXiaosuanCapabilities: () => new Promise(resolve => {
        resolveCapLock = () => resolve({ capabilities: makeCaps(false), message: '已锁定' });
      }),
      wakeXiaosuanVoice: () => new Promise(resolve => {
        resolveWake = () => resolve({ message: '已唤醒', status: makeStatus(true, 'listening') });
      }),
      readXiaosuanVoiceTranscript: () => {
        transcriptCalls += 1;
        if (transcriptCalls === 1) return Promise.resolve({ messages: [], turns: [], approvals: [] });
        return new Promise(resolve => {
          resolveBcastTranscript = () => resolve({
            messages: [{ id: 'b1', seq: 1, role: 'user', text: '广播', turnId: 'tb', source: 'broadcast' }],
            turns: [], approvals: [],
            status: makeStatus(true, 'idle'),
          });
        });
      },
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.41', deviceSessionKey: 'r14-cap-rev',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, true);

      // Start capability lock FIRST (remains in flight), then start wake AND broadcast while lock is in flight!
      vc.setCapabilityEnabled('voice_walk', false);
      vc = h.renderOnly();
      assert.equal(typeof resolveCapLock, 'function');
      vc.onWakeDog();
      vc.onSendBroadcast('广播');
      await h.settle();
      assert.equal(typeof resolveWake, 'function');
      assert.equal(typeof resolveBcastTranscript, 'function');

      // Capability lock resolves FIRST (clears activeCapabilitiesAbortRef and bumps capabilitiesSyncSeqRef)!
      resolveCapLock();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, false);

      // Now stale wake and broadcast transcript (started during lock) resolve with voice_walk:true!
      resolveWake();
      resolveBcastTranscript();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.capabilities.modules.voice_walk, false, 'R14-P2-05: wake/broadcast started during capability lock MUST NOT resurrect voice_walk:true');
    } finally {
      h.cleanup();
    }
  }

  // 2. R14-P2-06: E-Stop suppresses pending approval immediately AND prevents next 650ms normal poll from TTS-speaking the aborted turn!
  {
    let resolveApprovalRead = null;
    const spoken = [];
    let readCount = 0;
    const mockSvc = {
      ...makeBaseSvc(),
      speakRobotVoiceReply: txt => spoken.push(txt),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm1', initialStatus: null,
      }),
      readLingtuVoiceConversation: async () => {
        readCount += 1;
        if (readCount === 1) {
          return {
            messages: [{ id: 'm1', seq: 1, role: 'user', text: '去客厅', turnId: 't1' }],
            turns: [{ turnId: 't1', state: 'running', messageId: 'm1' }],
            approvals: [{ approvalId: 'ap-1', turnId: 't1', state: 'pending', summaryText: '移动到客厅' }],
          };
        }
        if (readCount === 2) {
          return await new Promise(resolve => {
            resolveApprovalRead = () => resolve({
              messages: [
                { id: 'm1', seq: 1, role: 'user', text: '去客厅', turnId: 't1' },
                { id: 'm2', seq: 2, role: 'assistant', text: 'stale-post-estop-reply', turnId: 't1' },
              ],
              turns: [{ turnId: 't1', state: 'completed', messageId: 'm1' }],
              approvals: [],
            });
          });
        }
        // Subsequent normal 650ms poll returning completed t1 reply!
        return {
          messages: [
            { id: 'm1', seq: 1, role: 'user', text: '去客厅', turnId: 't1' },
            { id: 'm2', seq: 2, role: 'assistant', text: 'stale-post-estop-reply', turnId: 't1' },
          ],
          turns: [{ turnId: 't1', state: 'completed', messageId: 'm1' }],
          approvals: [{ approvalId: 'ap-1', turnId: 't1', state: 'pending', summaryText: '移动到客厅' }],
        };
      },
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.42', deviceSessionKey: 'r14-estop-poll',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: true, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly(); h.flushEffects();
      assert.equal(vc.pendingApprovals.length, 1);

      vc.onDecideApproval('ap-1', true);
      await h.settle();
      assert.equal(typeof resolveApprovalRead, 'function');

      vc.onEstopVoice();
      vc = h.renderOnly();
      assert.equal(vc.pendingApprovals.length, 0, 'R14-P2-06: E-Stop must immediately clear pending approvals');

      resolveApprovalRead();
      await h.settle();
      // Trigger the next normal 650ms poll (which MUST actually invoke readCount >= 3)!
      h.advanceTimers(700);
      await h.settle();
      vc = h.renderOnly();
      assert.ok(readCount >= 3, `R15-P2-06: post-E-Stop poll must actually run (readCount=${readCount})`);
      assert.deepEqual(spoken, [], 'R14-P2-06: subsequent poll after E-Stop must NOT TTS-speak aborted turn reply');
      assert.equal(vc.pendingApprovals.length, 0, 'R14-P2-06: suppressed approval must not reappear on subsequent poll');
    } finally {
      h.cleanup();
    }
  }

  // 3. R14-P2-07: Cancelling Xiaosuan voice (hardwareBusy=true) followed immediately by onResetConversation()
  //    MUST release hardwareBusy cleanly instead of sticking at true!
  {
    let resolveStop = null;
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'xiaosuan', serviceOrigin: origin, defaultModel: 'xs',
        initialStatus: makeStatus(false, 'speaking'),
      }),
      stopXiaosuanVoice: () => new Promise(resolve => {
        resolveStop = () => resolve({ message: '已停' });
      }),
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.43', deviceSessionKey: 'r14-hwbusy',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.canStop, true);

      vc.onCancelTurn();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, true);
      assert.equal(typeof resolveStop, 'function');

      vc.onResetConversation();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, false, 'R14-P2-07: onResetConversation must release hardwareBusy owned by cancelled stop');
      resolveStop();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, false);
    } finally {
      h.cleanup();
    }
  }

  // 4. R14-P2-08 & R14-P2-10: Out-of-order stale empty submit GET AFTER newer poll confirmed 'q-msg' & 't-q'
  //    MUST NOT wipe messages/activeTurnId, AND HUD speech onFinal while turn is queued MUST NOT send a 2nd message!
  {
    let resolveStaleSubmitGet = null;
    let convGets = 0;
    let sendCount = 0;
    let deliverSpeechFinal = null;
    const mockSvc = {
      ...makeBaseSvc(),
      detectSpeechInputMode: async () => 'web',
      startSpeechInputCapture: ({ onFinal }) => {
        deliverSpeechFinal = onFinal;
        return { stop() {}, cancel() {} };
      },
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm-ord', initialStatus: null,
      }),
      sendLingtuVoiceMessage: async () => {
        sendCount += 1;
        return { kind: 'conversation', turnId: `t-q-${sendCount}`, state: 'queued' };
      },
      readLingtuVoiceConversation: async () => {
        convGets += 1;
        if (convGets === 1) return { messages: [], turns: [], approvals: [] }; // initial panel load
        if (convGets === 2) {
          // Stale submit GET holding empty snapshot (released AFTER poll #3!)
          return await new Promise(resolve => {
            resolveStaleSubmitGet = () => resolve({ messages: [], turns: [], approvals: [] });
          });
        }
        // Newer 650ms poll returning confirmed user message & running turn!
        return {
          messages: [{ id: 'srv-u1', seq: 1, role: 'user', text: 'q-msg', turnId: 't-q-1' }],
          turns: [{ turnId: 't-q-1', state: 'running', messageId: 'srv-u1' }],
          approvals: [],
        };
      },
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.44', deviceSessionKey: 'r14-order',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();

      vc.onSubmit('q-msg');
      await h.settle();
      vc = h.renderOnly(); h.flushEffects();
      assert.equal(sendCount, 1);
      assert.equal(typeof resolveStaleSubmitGet, 'function');

      // R14-P2-10: While t-q-1 is active (canSubmit === false), trigger HUD speech onFinal -> MUST NOT send a 2nd message!
      assert.equal(vc.canSubmit, false);
      vc.onStartHoldVoice();
      vc = h.renderOnly();
      assert.equal(typeof deliverSpeechFinal, 'function');
      deliverSpeechFinal('spoken-while-queued');
      await h.settle();
      assert.equal(sendCount, 1, 'R14-P2-10: speech onFinal while active turn is queued must NOT send a 2nd message');

      // Advance 650ms so newer poll #3 runs and confirms 'q-msg' & 't-q-1'!
      h.advanceTimers(700);
      await h.settle();
      vc = h.renderOnly();
      assert.equal(Array.from(vc.messages).some(m => m.text === 'q-msg'), true);
      assert.equal(vc.activeTurnId, 't-q-1');
      assert.equal(vc.busy, true);

      // Now release older empty submit GET #2 -> MUST be dropped so 'q-msg' & 't-q-1' remain intact!
      resolveStaleSubmitGet();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(Array.from(vc.messages).some(m => m.text === 'q-msg'), true, 'R14-P2-08: older empty submit GET must NOT wipe confirmed message');
      assert.equal(vc.activeTurnId, 't-q-1', 'R14-P2-08: older empty submit GET must NOT wipe confirmed active turn');
      assert.equal(vc.busy, true);
      assert.equal(vc.canSubmit, false);
    } finally {
      h.cleanup();
    }
  }

  // 5. R14-P2-09: Conversation POST succeeds ({ turnId:'t-acc', state:'queued' }), follow-up GET throws timeout ->
  //    MUST preserve user message, activeTurnId:'t-acc', busy:true, and MUST NOT show '发送失败'!
  {
    let convGetIdx = 0;
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm-acc', initialStatus: null,
      }),
      sendLingtuVoiceMessage: async () => ({ kind: 'conversation', turnId: 't-acc', state: 'queued' }),
      readLingtuVoiceConversation: async () => {
        convGetIdx += 1;
        if (convGetIdx === 1) return { messages: [], turns: [], approvals: [] };
        throw new Error('timeout');
      },
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.45', deviceSessionKey: 'r14-post-get-err',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();

      vc.onSubmit('accepted-cmd');
      await h.settle();
      vc = h.renderOnly();
      assert.equal(Array.from(vc.messages).some(m => m.text === 'accepted-cmd'), true, 'R14-P2-09: accepted user message must stay visible when follow-up GET times out');
      assert.equal(vc.activeTurnId, 't-acc', 'R14-P2-09: accepted activeTurnId must remain set on follow-up GET timeout');
      assert.equal(vc.busy, true);
      assert.equal(vc.errorText, null, 'R14-P2-09: follow-up GET timeout after accepted POST must NOT show 发送失败');
    } finally {
      h.cleanup();
    }
  }

  // 6. R15-P1-06: Closed-panel (open === false) conversation-mode HUD voice starts polling automatically,
  //    completes turn, speaks TTS, and unblocks the next HUD voice submission!
  {
    let deliverFinal = null;
    let sendCount = 0;
    let readCount = 0;
    const spoken = [];
    const mockSvc = {
      ...makeBaseSvc(),
      detectSpeechInputMode: async () => 'web',
      startSpeechInputCapture: ({ onFinal }) => {
        deliverFinal = onFinal;
        return { stop() {}, cancel() {} };
      },
      speakRobotVoiceReply: txt => spoken.push(txt),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'conversation', serviceOrigin: origin, defaultModel: 'm', initialStatus: null,
      }),
      sendLingtuVoiceMessage: async () => {
        sendCount += 1;
        return { kind: 'conversation', turnId: `t-hud-${sendCount}`, state: 'queued' };
      },
      readLingtuVoiceConversation: async () => {
        readCount += 1;
        if (readCount === 1) {
          return {
            messages: [{ id: 'u1', seq: 1, role: 'user', text: '去门口', turnId: 't-hud-1' }],
            turns: [{ turnId: 't-hud-1', state: 'queued', messageId: 'u1' }],
            approvals: [],
          };
        }
        return {
          messages: [
            { id: 'u1', seq: 1, role: 'user', text: '去门口', turnId: 't-hud-1' },
            { id: 'a1', seq: 2, role: 'assistant', text: '好的，我这就去门口', turnId: 't-hud-1' },
          ],
          turns: [{ turnId: 't-hud-1', state: 'completed', messageId: 'u1' }],
          approvals: [],
        };
      },
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.61', deviceSessionKey: 'r15-hud-closed',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: true, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.open, false);

      vc.onStartHoldVoice();
      vc = h.renderOnly();
      assert.equal(typeof deliverFinal, 'function');
      deliverFinal('去门口');
      await h.settle();
      vc = h.renderOnly(); h.flushEffects();
      assert.equal(sendCount, 1);
      assert.equal(vc.activeTurnId, 't-hud-1');
      assert.equal(vc.canSubmit, false);

      h.advanceTimers(700);
      await h.settle();
      vc = h.renderOnly(); h.flushEffects();
      assert.ok(readCount >= 2, `R15-P1-06: closed-panel conversation poll must run (readCount=${readCount})`);
      assert.equal(vc.activeTurnId, null, 'R15-P1-06: closed-panel turn must complete');
      assert.deepEqual(spoken, ['好的，我这就去门口'], 'R15-P1-06: closed-panel assistant reply must trigger TTS');
      assert.equal(vc.canSubmit, true, 'R15-P1-06: closed-panel HUD voice must unlock after completion');

      vc.onStartHoldVoice();
      vc = h.renderOnly();
      deliverFinal('回充电座');
      await h.settle();
      assert.equal(sendCount, 2, 'R15-P1-06: subsequent closed-panel HUD command must succeed');
    } finally {
      h.cleanup();
    }
  }

  // 7. R15-P2-05: Concurrent onToggleQuietMode + onCancelTurn + onResetConversation keeps hardwareBusy=true
  //    until onToggleQuietMode finishes, then clears cleanly to false!
  {
    let resolveQuiet = null;
    let resolveStop = null;
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'xiaosuan', serviceOrigin: origin, defaultModel: 'xs',
        initialStatus: makeStatus(false, 'speaking'),
      }),
      setXiaosuanQuietMode: () => new Promise(resolve => {
        resolveQuiet = () => resolve({ enabled: true, volume: 60, message: '已静音' });
      }),
      stopXiaosuanVoice: () => new Promise(resolve => {
        resolveStop = () => resolve({ message: '已停止' });
      }),
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.62', deviceSessionKey: 'r15-hwset',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();

      vc.onToggleQuietMode();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, true);
      assert.equal(typeof resolveQuiet, 'function');

      vc.onCancelTurn();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, true);
      assert.equal(typeof resolveStop, 'function');

      vc.onResetConversation();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, true, 'R15-P2-05: onResetConversation releasing cancel token must NOT drop hardwareBusy while quietMode is still in flight');

      resolveStop();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, true, 'R15-P2-05: aborted cancel finally must NOT drop hardwareBusy while quietMode is still in flight');

      resolveQuiet();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, false, 'R15-P2-05: hardwareBusy must clear once quietMode completes');
    } finally {
      h.cleanup();
    }
  }

  // 8. R16-P2-02: Same-render double onWakeDog() call only dispatches 1 wake RPC and never sticks hardwareBusy=true!
  {
    let wakeCalls = 0;
    let resolveWake = null;
    const mockSvc = {
      ...makeBaseSvc(),
      probeLingtuVoiceService: async ({ origin }) => ({
        mode: 'xiaosuan', serviceOrigin: origin, defaultModel: 'xs',
        initialStatus: makeStatus(false, 'idle'),
      }),
      wakeXiaosuanVoice: () => {
        wakeCalls += 1;
        return new Promise(resolve => {
          resolveWake = () => resolve({ message: '已唤醒', status: makeStatus(false, 'listening') });
        });
      },
    };
    const h = makeTimedHarness(mockSvc, () => ({
      appActive: true, connected: true, host: '192.168.50.63', deviceSessionKey: 'r16-wake-double',
      allowLocalHttp: true, volumePercent: 80, voiceReplyEnabled: false, onToggleVoiceReply() {},
    }));
    try {
      let vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      vc.setOpen(true);
      vc = h.renderOnly(); h.flushEffects(); await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, false);

      // Invoke onWakeDog twice inside the exact same render frame (stale hardwareBusy === false closure)!
      vc.onWakeDog();
      vc.onWakeDog();
      vc = h.renderOnly();
      assert.equal(wakeCalls, 1, 'R16-P2-02: same-render double onWakeDog must dispatch strictly 1 wake RPC');
      assert.equal(vc.hardwareBusy, true);
      resolveWake();
      await h.settle();
      vc = h.renderOnly();
      assert.equal(vc.hardwareBusy, false, 'R16-P2-02: hardwareBusy must clear cleanly after wake completes');
    } finally {
      h.cleanup();
    }
  }
});
