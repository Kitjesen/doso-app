import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  appendSemanticGuideStop,
  buildClarificationTitle,
  buildSemanticGuideBarViewModel,
  cancelSemanticGuide,
  canonicalizeRoomCategory,
  clarifySemanticGuide,
  createInitialEscortPacingState,
  createInitialSocialYieldState,
  DEFAULT_ESCORT_PACING_CONFIG,
  DEFAULT_SEMANTIC_GUIDE_CLIENT_ID,
  extractGuideQueryTarget,
  fetchSemanticGuideStatus,
  fetchSemanticPlaces,
  formatCandidateDisplayName,
  normalizeFloorLabel,
  parseGuideClarificationPayload,
  parseGuideSseUpdate,
  parseGuideStatusPayload,
  parseSemanticPlacesPayload,
  parseSocialYieldPayload,
  pauseSemanticGuide,
  resolveLocalSemanticCandidates,
  resumeSemanticGuide,
  setSemanticGuideMode,
  startSemanticGuide,
  stepEscortPacing,
  stepSocialYieldState,
} from '../src/services/lingtuSemanticGuide.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '..');

function makeJsonResponse(body, status = 200) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createRecordingFetch(responder) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const headers = new Headers(init.headers);
    calls.push({
      url: String(url),
      method: init.method ?? 'GET',
      clientId: headers.get('x-client-id'),
      contentType: headers.get('content-type'),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
    });
    return responder(String(url), init, calls.length);
  };
  return { calls, fetchImpl };
}

const SAMPLE_PLACES_PAYLOAD = {
  map_name: '研发中心',
  places: [
    {
      place_id: 'room:meeting_1f',
      level: 1,
      room_label: 'meeting_room',
      name: '会议室',
      floor_label: '1F',
      x: 12.0,
      y: 4.0,
      z: 0.0,
      radius_m: 3.0,
      neighbors: ['room:corridor_1f'],
      labels: ['projector', 'table'],
      visits: 8,
    },
    {
      place_id: 'room:meeting_2f',
      level: 1,
      room_label: 'meeting_room',
      name: '会议室',
      floor_label: '2F',
      x: 14.0,
      y: 34.0,
      z: 3.6,
      radius_m: 3.2,
      neighbors: ['room:corridor_1f'],
      labels: ['whiteboard', 'tv'],
      visits: 5,
    },
    {
      place_id: 'room:corridor_1f',
      level: 1,
      room_label: 'corridor',
      name: '1F 主走廊',
      x: 5.0,
      y: 4.0,
      z: 0.0,
      radius_m: 2.0,
      neighbors: ['room:meeting_1f', 'room:kitchen_1f', 'room:meeting_2f'],
    },
    {
      place_id: 'room:kitchen_1f',
      level: 1,
      room_label: 'kitchen',
      name: '茶水间',
      floor_label: '1F',
      x: 6.0,
      y: -3.0,
      z: 0.0,
      radius_m: 2.2,
      neighbors: ['room:corridor_1f'],
      labels: ['coffee', 'sink'],
    },
    {
      place_id: 'spot:coffee_bar',
      parent_place_id: 'room:kitchen_1f',
      level: 2,
      room_label: 'kitchen',
      name: '咖啡吧台',
      floor: '1F',
      center_x: 6.4,
      center_y: -3.2,
      center_z: 0.0,
      radius_m: 1.2,
    },
    // Malformed entry with NaN coordinates should be ignored safely.
    {
      place_id: 'room:broken',
      name: '损坏点',
      x: Number.NaN,
      y: 0,
    },
  ],
};

// ---------------------------------------------------------------------------
// 1. Semantic Room Layer Parsing & Fetch
// ---------------------------------------------------------------------------

test('parseSemanticPlacesPayload parses rooms, spots, floors, canonical categories, and undirected edges', () => {
  const layer = parseSemanticPlacesPayload(SAMPLE_PLACES_PAYLOAD);
  assert.equal(layer.mapName, '研发中心');
  assert.equal(layer.places.length, 5);
  assert.equal(layer.rooms.length, 4);
  assert.equal(layer.spots.length, 1);
  assert.equal(layer.byId['room:broken'], undefined);

  const m1 = layer.byId['room:meeting_1f'];
  const m2 = layer.byId['room:meeting_2f'];
  assert.equal(m1.floorLabel, '1F');
  assert.equal(m2.floorLabel, '2F');
  assert.equal(m1.roomLabel, 'meeting_room');
  assert.equal(layer.byId['spot:coffee_bar'].parentPlaceId, 'room:kitchen_1f');
  assert.equal(layer.byId['spot:coffee_bar'].x, 6.4);

  // Undirected topological edges deduplicated: corridor<->meeting_1f, corridor<->meeting_2f, corridor<->kitchen_1f
  assert.equal(layer.edges.length, 3);
  assert.equal(canonicalizeRoomCategory('茶水间'), 'kitchen');
  assert.equal(canonicalizeRoomCategory('天际会议室'), 'meeting_room');
  assert.equal(normalizeFloorLabel('二楼会议室'), '2F');
  assert.equal(normalizeFloorLabel('负一楼车库'), 'B1');
  assert.equal(normalizeFloorLabel('F3 展厅'), '3F');
});

test('fetchSemanticPlaces sends X-Client-Id and encodes mapName', async () => {
  const { calls, fetchImpl } = createRecordingFetch(() => makeJsonResponse(SAMPLE_PLACES_PAYLOAD));
  const result = await fetchSemanticPlaces('http://192.168.10.2:5050/', '研发中心 1F', {
    clientId: 'g20-handheld',
    fetchImpl,
  });

  assert.equal(result.ok, true);
  assert.equal(result.supported, true);
  assert.equal(result.degraded, false);
  assert.equal(result.layer.places.length, 5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(
    calls[0].url,
    'http://192.168.10.2:5050/api/v1/maps/%E7%A0%94%E5%8F%91%E4%B8%AD%E5%BF%83%201F/places',
  );
  assert.equal(calls[0].clientId, 'g20-handheld');
});

test('fetchSemanticPlaces degrades gracefully on 404 and network errors', async () => {
  const notFound = createRecordingFetch(() => makeJsonResponse({ detail: 'not found' }, 404));
  const res404 = await fetchSemanticPlaces('http://10.0.0.2:5050', '展厅1F', {
    fetchImpl: notFound.fetchImpl,
  });
  assert.equal(res404.ok, false);
  assert.equal(res404.supported, false);
  assert.equal(res404.degraded, true);
  assert.equal(res404.status, 404);
  assert.equal(res404.layer.places.length, 0);
  assert.equal(notFound.calls[0].clientId, DEFAULT_SEMANTIC_GUIDE_CLIENT_ID);

  const networkFail = await fetchSemanticPlaces('http://10.0.0.2:5050', '展厅1F', {
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  assert.equal(networkFail.ok, false);
  assert.equal(networkFail.supported, false);
  assert.equal(networkFail.degraded, true);
  assert.equal(networkFail.layer.places.length, 0);
});

// ---------------------------------------------------------------------------
// 2. Natural Language Parsing & Ambiguity Disambiguation (1F vs 2F)
// ---------------------------------------------------------------------------

test('resolveLocalSemanticCandidates triggers ambiguity clarification for 1F 会议室 vs 2F 会议室', () => {
  const layer = parseSemanticPlacesPayload(SAMPLE_PLACES_PAYLOAD);
  const res = resolveLocalSemanticCandidates('带我去会议室', layer.rooms, [0, 4]);

  assert.equal(res.status, 'needs_clarification');
  assert.equal(res.match, null);
  assert.ok(res.clarification);
  assert.equal(res.clarification.title, '去哪个会议室？');
  assert.equal(res.clarification.candidates.length, 2);
  assert.deepEqual(
    res.clarification.candidates.map(c => c.displayName),
    ['1F 会议室', '2F 会议室'],
  );
  // Nearest room (1F at 12m) comes first, 2F (~33.1m) second.
  assert.equal(res.clarification.candidates[0].placeId, 'room:meeting_1f');
  assert.equal(res.clarification.candidates[0].distanceM, 12);
  assert.equal(res.clarification.candidates[1].placeId, 'room:meeting_2f');
  assert.ok((res.clarification.candidates[1].distanceM ?? 0) > 30);
});

test('resolveLocalSemanticCandidates disambiguates directly when user specifies floor (2F / 二楼)', () => {
  const layer = parseSemanticPlacesPayload(SAMPLE_PLACES_PAYLOAD);

  const byAlpha = resolveLocalSemanticCandidates('带我去2F会议室', layer.rooms, [0, 4]);
  assert.equal(byAlpha.status, 'resolved');
  assert.equal(byAlpha.floorFilter, '2F');
  assert.equal(byAlpha.clarification, null);
  assert.equal(byAlpha.match?.placeId, 'room:meeting_2f');
  assert.equal(byAlpha.match?.displayName, '2F 会议室');

  const byZh = resolveLocalSemanticCandidates('请带我到二楼会议室', layer.rooms, [0, 4]);
  assert.equal(byZh.status, 'resolved');
  assert.equal(byZh.match?.placeId, 'room:meeting_2f');
});

test('resolveLocalSemanticCandidates resolves named twin meeting rooms and unique synonyms', () => {
  const twinLayer = parseSemanticPlacesPayload({
    map_name: '研发中心1F',
    places: [
      { place_id: 'room:horizon', level: 1, room_label: 'meeting_room', name: '天际会议室', floor_label: '1F', x: 18, y: 0 },
      { place_id: 'room:nova', level: 1, room_label: 'meeting_room', name: '新星会议室', floor_label: '1F', x: 42, y: 0 },
      { place_id: 'room:pantry', level: 1, room_label: 'kitchen', name: '茶水间', floor_label: '1F', x: 8, y: 0 },
    ],
  });

  const ambiguous = resolveLocalSemanticCandidates('去会议室', twinLayer.rooms, [0, 0]);
  assert.equal(ambiguous.status, 'needs_clarification');
  assert.deepEqual(
    ambiguous.clarification?.candidates.map(c => c.label),
    ['天际会议室', '新星会议室'],
  );

  const exact = resolveLocalSemanticCandidates('带我去天际会议室', twinLayer.rooms, [0, 0]);
  assert.equal(exact.status, 'resolved');
  assert.equal(exact.match?.placeId, 'room:horizon');

  const pantry = resolveLocalSemanticCandidates('顺便去一下茶水间', twinLayer.rooms, [0, 0]);
  assert.equal(pantry.status, 'resolved');
  assert.equal(pantry.match?.placeId, 'room:pantry');

  const none = resolveLocalSemanticCandidates('带我去月球基地', twinLayer.rooms, [0, 0]);
  assert.equal(none.status, 'unmatched');
  assert.equal(none.candidates.length, 0);
});

test('extractGuideQueryTarget, formatCandidateDisplayName, and buildClarificationTitle stay clean', () => {
  assert.equal(extractGuideQueryTarget('  「带我去会议室！」 ').targetText, '会议室');
  assert.equal(buildClarificationTitle('带我去会议室'), '去哪个会议室？');
  assert.equal(formatCandidateDisplayName('会议室', '1F'), '1F 会议室');
  assert.equal(formatCandidateDisplayName('1F 会议室', '1F'), '1F 会议室');
});

test('startSemanticGuide + clarifySemanticGuide handle server needs_clarification flow with X-Client-Id', async () => {
  const { calls, fetchImpl } = createRecordingFetch(url => {
    if (url.endsWith('/api/v1/guide/start')) {
      return makeJsonResponse({
        trip_id: 'guide-abc123',
        status: 'needs_clarification',
        query: '带我去会议室',
        anchor: {
          kind: 'place',
          label: '会议室',
          needs_clarification: true,
          status: 'ambiguous',
          clarity_score: 0.45,
        },
        alternatives: [
          { place_id: 'room:meeting_1f', label: '会议室', floor_label: '1F', distance_m: 14.2, x: 14, y: 0 },
          { place_id: 'room:meeting_2f', label: '会议室', floor_label: '2F', distance_m: 36.0, x: 14, y: 30, z: 3.6 },
        ],
      });
    }
    if (url.endsWith('/api/v1/guide/guide-abc123/clarify')) {
      return makeJsonResponse({
        ok: true,
        trip_id: 'guide-abc123',
        mode: 'escort',
        status: 'started',
        anchor: {
          kind: 'place',
          label: '1F 会议室',
          place_id: 'room:meeting_1f',
          room: 'meeting_room',
          target_xyz: [14, 0, 0],
          arrival_yaw: 0.5,
        },
        waypoints: [
          { waypoint_id: 'room:corridor_1f', place_id: 'room:corridor_1f', label: '主走廊', x: 6, y: 0, z: 0, pass_through: true },
          { waypoint_id: 'room:meeting_1f', place_id: 'room:meeting_1f', label: '1F 会议室', x: 14, y: 0, z: 0, pass_through: false },
        ],
      });
    }
    return makeJsonResponse({}, 404);
  });

  const startRes = await startSemanticGuide(
    'http://192.168.1.50:5050',
    { query: '带我去会议室', mode: 'escort', narration: true },
    { clientId: 'doso-qa-client', fetchImpl },
  );

  assert.equal(startRes.ok, true);
  assert.equal(startRes.status, 'needs_clarification');
  assert.equal(startRes.tripId, 'guide-abc123');
  assert.equal(startRes.clarification?.title, '去哪个会议室？');
  assert.deepEqual(
    startRes.clarification?.candidates.map(c => c.displayName),
    ['1F 会议室', '2F 会议室'],
  );
  assert.equal(calls[0].clientId, 'doso-qa-client');
  assert.equal(calls[0].body.client_id, 'doso-qa-client');

  const clarifyRes = await clarifySemanticGuide(
    'http://192.168.1.50:5050',
    'guide-abc123',
    'room:meeting_1f',
    { clientId: 'doso-qa-client', fetchImpl },
  );

  assert.equal(clarifyRes.ok, true);
  assert.equal(clarifyRes.status, 'started');
  assert.equal(clarifyRes.clarification, null);
  assert.equal(clarifyRes.anchor?.label, '1F 会议室');
  assert.equal(clarifyRes.waypoints.length, 2);
  assert.equal(calls[1].clientId, 'doso-qa-client');
  assert.equal(calls[1].body.place_id, 'room:meeting_1f');
  assert.equal(calls[1].body.client_id, 'doso-qa-client');
});

test('parseGuideClarificationPayload supports nested anchor.alternatives format', () => {
  const prompt = parseGuideClarificationPayload(
    {
      trip_id: 'trip-nested',
      destination: '去会议室',
      anchor: {
        needs_clarification: true,
        alternatives: [
          { place_id: 'p1', name: '1F 会议室', distance_m: 10 },
          { place_id: 'p2', name: '2F 会议室', distance_m: 28 },
        ],
      },
    },
    '去会议室',
  );
  assert.ok(prompt);
  assert.equal(prompt.tripId, 'trip-nested');
  assert.equal(prompt.candidates.length, 2);
  assert.equal(prompt.candidates[0].displayName, '1F 会议室');
  assert.equal(prompt.candidates[1].displayName, '2F 会议室');
});

// ---------------------------------------------------------------------------
// 3. All Guide Endpoints: X-Client-Id & 404 Graceful Degradation
// ---------------------------------------------------------------------------

test('all guide endpoints send X-Client-Id and gracefully degrade on 404', async () => {
  const { calls, fetchImpl } = createRecordingFetch(() => makeJsonResponse({ error: 'not_found' }, 404));
  const opts = { clientId: 'client-404-check', fetchImpl };
  const origin = 'http://192.168.5.10:5050';

  const start404 = await startSemanticGuide(origin, { query: '去茶水间' }, opts);
  const clarify404 = await clarifySemanticGuide(origin, 't1', 'room:1', opts);
  const append404 = await appendSemanticGuideStop(origin, 't1', { query: '茶水间' }, opts);
  const mode404 = await setSemanticGuideMode(origin, 't1', 'direct', opts);
  const pause404 = await pauseSemanticGuide(origin, 't1', 'operator', opts);
  const resume404 = await resumeSemanticGuide(origin, 't1', 'operator', opts);
  const cancel404 = await cancelSemanticGuide(origin, 't1', 'operator', opts);
  const status404 = await fetchSemanticGuideStatus(origin, opts);

  for (const res of [start404, clarify404, append404, mode404, pause404, resume404, cancel404, status404]) {
    assert.equal(res.ok, false);
    assert.equal(res.supported, false);
    assert.equal(res.degraded, true);
  }
  assert.equal(start404.status, 'unsupported');
  assert.equal(status404.snapshot, null);

  assert.equal(calls.length, 8);
  for (const call of calls) {
    assert.equal(call.clientId, 'client-404-check', `missing X-Client-Id on ${call.url}`);
    if (call.method === 'POST') {
      assert.equal(call.body?.client_id, 'client-404-check', `missing client_id body on ${call.url}`);
    }
  }
});

test('guide control actions succeed with 200 and parse guide status / SSE payloads', async () => {
  const { fetchImpl } = createRecordingFetch(url => {
    if (url.endsWith('/api/v1/guide/status')) {
      return makeJsonResponse({
        trip_id: 'guide-88',
        stage: 'paused_waiting_companion',
        mode: 'escort',
        destination_label: '会议室',
        active_room: 'corridor',
        remaining_distance_m: 14.0,
        companion_distance_m: 3.5,
        paused_for_companion: true,
        speed_limit_mps: 0.0,
        latest_narration: '我在这里等你',
        social_yield: {
          active: true,
          corridor_width_m: 1.12,
          pedestrian_distance_m: 2.1,
          narration: '请您先通过',
        },
      });
    }
    return makeJsonResponse({ ok: true, accepted: true });
  });

  const opts = { fetchImpl, clientId: 'doso-mobile' };
  const origin = 'http://192.168.5.10:5050';

  assert.equal((await appendSemanticGuideStop(origin, 'guide-88', { placeId: 'room:kitchen_1f', dwellS: 5 }, opts)).ok, true);
  assert.equal((await setSemanticGuideMode(origin, 'guide-88', 'direct', opts)).message, '已切直达');
  assert.equal((await pauseSemanticGuide(origin, 'guide-88', 'manual', opts)).ok, true);
  assert.equal((await resumeSemanticGuide(origin, 'guide-88', 'manual', opts)).ok, true);
  assert.equal((await cancelSemanticGuide(origin, 'guide-88', 'manual', opts)).ok, true);

  const statusRes = await fetchSemanticGuideStatus(origin, opts);
  assert.equal(statusRes.ok, true);
  assert.equal(statusRes.snapshot?.stage, 'paused_waiting_companion');
  assert.equal(statusRes.snapshot?.remainingDistanceM, 14);
  assert.equal(statusRes.snapshot?.companionDistanceM, 3.5);
  assert.equal(statusRes.snapshot?.pausedForCompanion, true);
  assert.equal(statusRes.snapshot?.socialYield.active, true);
  assert.equal(statusRes.snapshot?.socialYield.badgeLabel, '礼让行人');

  const sseSnap = parseGuideSseUpdate({
    type: 'guide.update',
    data: {
      trip_id: 'guide-88',
      stage: 'escorting',
      mode: 'escort',
      destination_label: '会议室',
      remaining_distance_m: 9.2,
      companion_distance_m: 1.4,
      paused_for_companion: false,
      social_yield: false,
    },
  });
  assert.equal(sseSnap?.stage, 'escorting');
  assert.equal(sseSnap?.remainingDistanceM, 9.2);
  assert.equal(sseSnap?.socialYield.active, false);

  assert.equal(parseGuideStatusPayload(null), null);
});

// ---------------------------------------------------------------------------
// 4. Companion Escort Pacing State Machine (Dynamic Pacing & Hysteresis)
// ---------------------------------------------------------------------------

test('stepEscortPacing transitions smoothly across leading -> slowing -> waiting_companion -> leading with hysteresis', () => {
  let state = createInitialEscortPacingState('escort');
  assert.equal(state.phase, 'leading');
  assert.equal(state.badgeLabel, '领路中');
  assert.equal(state.targetSpeedMps, DEFAULT_ESCORT_PACING_CONFIG.normalSpeedMps);

  // Close follow (1.2m <= 1.6m): normal leading pace
  state = stepEscortPacing(state, { companionDistanceM: 1.2 });
  assert.equal(state.phase, 'leading');
  assert.equal(state.targetSpeedMps, 0.85);
  assert.equal(state.command, 'none');

  // Deadband (1.8m in (1.6, 2.0]): stays leading without jitter
  state = stepEscortPacing(state, { companionDistanceM: 1.8 });
  assert.equal(state.phase, 'leading');
  assert.equal(state.targetSpeedMps, 0.85);
  assert.equal(state.command, 'none');

  // Companion lags to 2.5m (> 2.0m): slows down to 0.45 m/s
  state = stepEscortPacing(state, { companionDistanceM: 2.5 });
  assert.equal(state.phase, 'slowing');
  assert.equal(state.badgeLabel, '慢速领路');
  assert.equal(state.targetSpeedMps, 0.45);
  assert.equal(state.command, 'slow');

  // Deadband from slowing (1.8m in (1.6, 2.0]): stays slowing (anti-chatter)
  state = stepEscortPacing(state, { companionDistanceM: 1.8 });
  assert.equal(state.phase, 'slowing');
  assert.equal(state.targetSpeedMps, 0.45);
  assert.equal(state.command, 'none');

  // Companion falls far behind (3.6m > 3.2m): pauses and waits ("等你跟上")
  state = stepEscortPacing(state, { companionDistanceM: 3.6 });
  assert.equal(state.phase, 'waiting_companion');
  assert.equal(state.badgeLabel, '等你跟上');
  assert.equal(state.pausedForCompanion, true);
  assert.equal(state.targetSpeedMps, 0);
  assert.equal(state.command, 'pause');
  assert.equal(state.narrationCue, '我在这里等你');
  assert.equal(state.tone, 'warn');

  // Still lagged at 2.4m (between 1.6m and 3.2m): MUST remain waiting_companion (no premature resume!)
  state = stepEscortPacing(state, { companionDistanceM: 2.4 });
  assert.equal(state.phase, 'waiting_companion');
  assert.equal(state.badgeLabel, '等你跟上');
  assert.equal(state.pausedForCompanion, true);
  assert.equal(state.command, 'none');
  assert.equal(state.narrationCue, null);

  // Even at 1.7m (> 1.6m): still waiting
  state = stepEscortPacing(state, { companionDistanceM: 1.7 });
  assert.equal(state.phase, 'waiting_companion');
  assert.equal(state.pausedForCompanion, true);

  // Companion catches up to 1.5m (<= 1.6m): resumes smoothly to normal leading!
  state = stepEscortPacing(state, { companionDistanceM: 1.5 });
  assert.equal(state.phase, 'leading');
  assert.equal(state.badgeLabel, '领路中');
  assert.equal(state.pausedForCompanion, false);
  assert.equal(state.targetSpeedMps, 0.85);
  assert.equal(state.command, 'resume');
  assert.equal(state.narrationCue, '继续前进');
});

test('stepEscortPacing handles direct mode override, manual pause, occlusion null, and arrival', () => {
  // Start waiting for companion
  let state = stepEscortPacing(createInitialEscortPacingState('escort'), { companionDistanceM: 4.0 });
  assert.equal(state.phase, 'waiting_companion');

  // Switching to direct mode immediately resumes and ignores companion lag
  state = stepEscortPacing(state, { mode: 'direct', companionDistanceM: 6.0 });
  assert.equal(state.phase, 'direct');
  assert.equal(state.badgeLabel, '直达中');
  assert.equal(state.pausedForCompanion, false);
  assert.equal(state.targetSpeedMps, 0.85);
  assert.equal(state.command, 'resume');
  assert.equal(state.distanceRatio, 1);

  // Manual pause stops motion
  state = stepEscortPacing(state, { mode: 'escort', manuallyPaused: true, companionDistanceM: 1.2 });
  assert.equal(state.phase, 'paused_manual');
  assert.equal(state.badgeLabel, '已暂停');
  assert.equal(state.targetSpeedMps, 0);
  assert.equal(state.command, 'pause');

  // Unpausing with null distance recovers gracefully to leading
  state = stepEscortPacing(state, { manuallyPaused: false, companionDistanceM: null });
  assert.equal(state.phase, 'leading');
  assert.equal(state.command, 'resume');

  // Arrival state
  state = stepEscortPacing(state, { arrived: true });
  assert.equal(state.phase, 'arrived');
  assert.equal(state.badgeLabel, '已到达');
  assert.equal(state.targetSpeedMps, 0);
});

// ---------------------------------------------------------------------------
// 5. Narrow-Corridor Pedestrian Social Yielding State Machine
// ---------------------------------------------------------------------------

test('stepSocialYieldState activates 礼让行人 in narrow corridor, stops in ultra-narrow, enforces cooldown, and clears with hysteresis', () => {
  let yieldState = createInitialSocialYieldState();
  assert.equal(yieldState.active, false);
  assert.equal(yieldState.badgeLabel, null);

  // Wide corridor (2.0m): no social yield triggered
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: true,
    pedestrianDistanceM: 2.0,
    corridorWidthM: 2.0,
    nowMs: 1_000,
  });
  assert.equal(yieldState.active, false);

  // Narrow corridor (1.18m < 1.35m) with oncoming pedestrian (2.4m < 3.0m) -> yield_right
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: true,
    pedestrianDistanceM: 2.4,
    corridorWidthM: 1.18,
    nowMs: 2_000,
  });
  assert.equal(yieldState.active, true);
  assert.equal(yieldState.phase, 'yield_right');
  assert.equal(yieldState.badgeLabel, '礼让行人');
  assert.equal(yieldState.detailLabel, '靠右慢行');
  assert.equal(yieldState.speedLimitMps, 0.3);
  assert.equal(yieldState.lateralBiasM, 0.42);
  assert.equal(yieldState.holdBlockageGate, true);
  assert.equal(yieldState.narrationText, '请您先通过');

  // Tightens to ultra-narrow (0.88m < 0.95m) within 8s cooldown -> yield_stop, no duplicate narration spam
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: true,
    pedestrianDistanceM: 1.6,
    corridorWidthM: 0.88,
    nowMs: 4_000,
  });
  assert.equal(yieldState.active, true);
  assert.equal(yieldState.phase, 'yield_stop');
  assert.equal(yieldState.badgeLabel, '礼让行人');
  assert.equal(yieldState.detailLabel, '靠右让行');
  assert.equal(yieldState.speedLimitMps, 0);
  assert.equal(yieldState.narrationText, null);

  // Pedestrian at 3.2m (between engage 3.0m and clear 3.4m): stays yielding (hysteresis)
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: true,
    pedestrianDistanceM: 3.2,
    corridorWidthM: 1.2,
    nowMs: 5_000,
  });
  assert.equal(yieldState.active, true);

  // Pedestrian passed (no longer detected): clears cleanly
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: false,
    corridorWidthM: 1.2,
    nowMs: 6_000,
  });
  assert.equal(yieldState.active, false);
  assert.equal(yieldState.phase, 'clear');
  assert.equal(yieldState.holdBlockageGate, false);

  // New pedestrian arrives only 2s after last narration (within 8s cooldown): yields without re-speaking
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: true,
    pedestrianDistanceM: 2.0,
    corridorWidthM: 1.15,
    nowMs: 7_000,
  });
  assert.equal(yieldState.active, true);
  assert.equal(yieldState.narrationText, null);

  // Clears and re-enters after >= 8s cooldown (11_000 - 2_000 = 9_000 >= 8_000): speaks again
  yieldState = stepSocialYieldState(yieldState, { pedestrianDetected: false, nowMs: 10_500 });
  yieldState = stepSocialYieldState(yieldState, {
    pedestrianDetected: true,
    pedestrianDistanceM: 2.2,
    corridorWidthM: 1.1,
    nowMs: 11_000,
  });
  assert.equal(yieldState.active, true);
  assert.equal(yieldState.narrationText, '请您先通过');
});

test('parseSocialYieldPayload handles boolean and object payloads', () => {
  assert.equal(parseSocialYieldPayload(false).active, false);
  const simple = parseSocialYieldPayload(true);
  assert.equal(simple.active, true);
  assert.equal(simple.badgeLabel, '礼让行人');
  assert.equal(simple.detailLabel, '靠右慢行');

  const stopObj = parseSocialYieldPayload({
    active: true,
    corridor_width_m: 0.85,
    pedestrian_distance_m: 1.3,
    cue: '请您先通过',
  });
  assert.equal(stopObj.phase, 'yield_stop');
  assert.equal(stopObj.speedLimitMps, 0);
  assert.equal(stopObj.narrationText, '请您先通过');
});

// ---------------------------------------------------------------------------
// 6. View-Model & SemanticGuideBar Zero-Preachy / Dual-Theme Contract
// ---------------------------------------------------------------------------

test('buildSemanticGuideBarViewModel formats 领路中 · 距会议室 14m, 等你跟上, 礼让行人, and clarification states', () => {
  const leadingPacing = stepEscortPacing(createInitialEscortPacingState('escort'), {
    companionDistanceM: 1.4,
  });
  const leadingVm = buildSemanticGuideBarViewModel({
    destinationLabel: '会议室',
    remainingDistanceM: 14,
    pacing: leadingPacing,
  });

  assert.equal(leadingVm.visible, true);
  assert.equal(leadingVm.showBottomBar, true);
  assert.equal(leadingVm.headline, '领路中 · 距会议室 14m');
  assert.equal(leadingVm.showCompanionBar, true);
  assert.equal(leadingVm.companionLabel, '随行 1.4m');
  assert.equal(leadingVm.pauseButtonLabel, '暂停');
  assert.equal(leadingVm.cancelButtonLabel, '取消');

  const waitingPacing = stepEscortPacing(leadingPacing, { companionDistanceM: 3.6 });
  const yieldState = stepSocialYieldState(createInitialSocialYieldState(), {
    pedestrianDetected: true,
    pedestrianDistanceM: 2.0,
    corridorWidthM: 1.15,
    nowMs: 1_000,
  });
  const waitingVm = buildSemanticGuideBarViewModel({
    destinationLabel: '会议室',
    remainingDistanceM: 14,
    pacing: waitingPacing,
    socialYield: yieldState,
  });
  assert.equal(waitingVm.headline, '等你跟上 · 距会议室 14m');
  assert.equal(waitingVm.companionLabel, '等你跟上 · 3.6m');
  assert.equal(waitingVm.pauseButtonLabel, '继续');
  assert.equal(waitingVm.showSocialYield, true);
  assert.equal(waitingVm.socialYieldBadge, '礼让行人');
  assert.equal(waitingVm.socialYieldDetail, '靠右慢行');

  const arrivedVm = buildSemanticGuideBarViewModel({
    destinationLabel: '会议室',
    remainingDistanceM: 0,
    stage: 'arrived',
  });
  assert.equal(arrivedVm.headline, '已到达 · 会议室');
  assert.equal(arrivedVm.showCompanionBar, false);
  assert.equal(arrivedVm.cancelButtonLabel, '关闭');

  const idleVm = buildSemanticGuideBarViewModel({ stage: 'idle' });
  assert.equal(idleVm.visible, false);
});

test('SemanticGuideBar.tsx enforces dual theme tokens, required controls, and zero internal jargon / preachy text', () => {
  const componentPath = path.join(APP_ROOT, 'src', 'components', 'SemanticGuideBar.tsx');
  const source = fs.readFileSync(componentPath, 'utf8');

  // Dual theme integration
  assert.match(source, /getControlThemeTokens/);
  assert.match(source, /ControlVisualTheme/);
  assert.match(source, /paletteMode === 'daylight'/);

  // Core UI surfaces and controls
  assert.match(source, /export function SocialYieldBadge/);
  assert.match(source, /export function SemanticClarificationCard/);
  assert.match(source, /export function SemanticGuideBottomBar/);
  assert.match(source, /export function SemanticGuideBar/);
  assert.match(source, /semantic-clarification-card/);
  assert.match(source, /semantic-guide-bottom-bar/);
  assert.match(source, /semantic-companion-bar/);
  assert.match(source, /semantic-social-yield-badge/);
  assert.match(source, /确认取消/);
  assert.match(source, /陪行/);
  assert.match(source, /直达/);

  // Strictly forbid internal implementation details or preachy disclaimers in UI component
  const forbiddenTerms = [
    'PlaceForest',
    'GuideController',
    'Social-MPPI',
    'Zenoh',
    'gateway_rt',
    'SQLite',
    '暂未接入',
    '仅作预览',
    '暂不可用',
    'HTTP 404',
  ];
  for (const term of forbiddenTerms) {
    assert.equal(source.includes(term), false, `SemanticGuideBar.tsx must not contain forbidden term: ${term}`);
  }
});
