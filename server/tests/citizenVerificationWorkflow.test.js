import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';

function createVerificationWorkflowMock() {
  let seq = 1000;
  const nextUuid = () => {
    seq += 1;
    return `00000000-0000-4000-9300-${String(seq).padStart(12, '0')}`;
  };

  const nowIso = new Date().toISOString();
  const CITIZEN_A = 'cccc0001-0000-4000-8000-000000000001'; // Reporter (Bejai)
  const CITIZEN_B = 'cccc0002-0000-4000-8000-000000000002'; // GPS within 1km
  const CITIZEN_C = 'cccc0003-0000-4000-8000-000000000003'; // Multiple followed_locations (1 within 1km, 1 far)
  const CITIZEN_D = 'cccc0004-0000-4000-8000-000000000004'; // Outside 1km (Surathkal)
  const CITIZEN_E = 'cccc0005-0000-4000-8000-000000000005'; // Updates location AFTER report submitted
  const GOV_USER = 'gggg0001-0000-4000-8000-000000000001';

  const db = {
    profiles: [
      { id: CITIZEN_A, email: 'a@kudla.in', full_name: 'Citizen A', role: 'citizen', account_status: 'active', notification_prefs: { new_issues: true, verification: true } },
      { id: CITIZEN_B, email: 'b@kudla.in', full_name: 'Citizen B', role: 'citizen', account_status: 'active', notification_prefs: { new_issues: true, verification: true } },
      { id: CITIZEN_C, email: 'c@kudla.in', full_name: 'Citizen C', role: 'citizen', account_status: 'active', notification_prefs: { new_issues: true, verification: true } },
      { id: CITIZEN_D, email: 'd@kudla.in', full_name: 'Citizen D', role: 'citizen', account_status: 'active', notification_prefs: { new_issues: true, verification: true } },
      { id: CITIZEN_E, email: 'e@kudla.in', full_name: 'Citizen E', role: 'citizen', account_status: 'active', notification_prefs: { new_issues: true, verification: true } },
      { id: GOV_USER, email: 'gov@kudla.gov', full_name: 'Gov Officer', role: 'department_officer', account_status: 'active' },
    ],
    issue_categories: [
      { id: '33333333-3333-4333-8333-333333333304', slug: 'water-pipeline-leakage', name: 'Water pipeline leakage', default_department_id: '11111111-1111-4111-8111-111111111104' },
    ],
    departments: [
      { id: '11111111-1111-4111-8111-111111111104', name: 'Water Supply & Pipelines', code: 'DEPT-WATER', is_active: true },
    ],
    jurisdictions: [
      { id: '22222222-2222-4222-8222-222222222203', name: 'Bejai & Lalbagh', code: 'WARD-31', authority_name: 'MCC', center_lat: 12.8872, center_lng: 74.8415, locality_names: ['Bejai'] },
    ],
    highway_corridors: [],
    department_jurisdiction_map: [],
    citizen_locations: [
      // Citizen B: ~380m from Bejai (12.8872, 74.8415)
      { id: 'loc-b', user_id: CITIZEN_B, latitude: 12.8902, longitude: 74.8432, permission_status: 'granted', captured_at: nowIso },
      // Citizen D: ~12.5km away in Surathkal
      { id: 'loc-d', user_id: CITIZEN_D, latitude: 12.9912, longitude: 74.7938, permission_status: 'granted', captured_at: nowIso },
    ],
    followed_locations: [
      // Citizen C has TWO followed locations: Office (~250m from Bejai) + Home (~450m from Bejai, both within radius -> must dedupe to 1 notification!)
      { id: 'fl-c1', user_id: CITIZEN_C, label: 'Office', locality: 'Bejai', latitude: 12.8891, longitude: 74.8425, radius_meters: 1000, notify_new_issues: true, notify_repairs: true },
      { id: 'fl-c2', user_id: CITIZEN_C, label: 'Gym', locality: 'Lalbagh', latitude: 12.8850, longitude: 74.8435, radius_meters: 800, notify_new_issues: true, notify_repairs: true },
      // Citizen D has a followed location far away in Ullal (~8km)
      { id: 'fl-d1', user_id: CITIZEN_D, label: 'Home', locality: 'Ullal', latitude: 12.8155, longitude: 74.8572, radius_meters: 1000, notify_new_issues: true, notify_repairs: true },
    ],
    master_issues: [],
    reports: [],
    issue_reports: [],
    report_media: [],
    evidence_analysis: [],
    risk_assessments: [],
    scoring_configurations: [{ id: 'sc-1', version: 'DEMO-v1', is_active: true }],
    scoring_criteria: [],
    community_verification_requests: [],
    community_verification_votes: [],
    community_validations: [],
    notifications: [],
    audit_logs: [],
    routing_records: [],
    fcm_device_tokens: [],
  };

  function enrich(table, row) {
    if (!row) return row;
    const copy = { ...row };
    if (table === 'citizen_locations') {
      copy.profile = db.profiles.find((p) => p.id === row.user_id) || null;
    }
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.jurisdiction = db.jurisdictions.find((j) => j.id === row.jurisdiction_id) || null;
      copy.media = db.report_media.filter((m) => m.master_issue_id === row.id);
    }
    if (table === 'community_verification_requests') {
      copy.master_issue = enrich('master_issues', db.master_issues.find((m) => m.id === row.master_issue_id));
    }
    return copy;
  }

  function makeBuilder(table) {
    const state = { filters: [], op: 'select', payload: null, singleMode: null, onConflict: null, ignoreDuplicates: false };
    const exec = async () => {
      const rows = db[table] || [];
      const matches = (r) =>
        state.filters.every((f) => {
          if (f.type === 'eq') return r[f.col] === f.val;
          if (f.type === 'neq') return r[f.col] !== f.val;
          if (f.type === 'ilike') return String(r[f.col] || '').toLowerCase() === String(f.val || '').toLowerCase();
          if (f.type === 'in') return f.vals.includes(r[f.col]);
          if (f.type === 'not_in') return !f.vals.includes(r[f.col]);
          return true;
        });

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const row = { id: item.id || nextUuid(), created_at: new Date().toISOString(), ...item };
          if (table === 'master_issues' && !row.issue_code) row.issue_code = `KD-${seq}`;
          if (table === 'reports' && !row.report_code) row.report_code = `RPT-${seq}`;
          db[table].push(row);
          return enrich(table, row);
        });
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: inserted[0] || null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (state.op === 'upsert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const out = [];
        for (const item of items) {
          let existingIdx = -1;
          if (table === 'citizen_locations') {
            existingIdx = rows.findIndex((r) => r.user_id === item.user_id);
          } else if (table === 'community_verification_requests') {
            existingIdx = rows.findIndex(
              (r) => r.master_issue_id === item.master_issue_id && r.citizen_user_id === item.citizen_user_id
            );
          }
          if (existingIdx >= 0) {
            if (!state.ignoreDuplicates) {
              rows[existingIdx] = { ...rows[existingIdx], ...item, updated_at: new Date().toISOString() };
            }
            out.push(enrich(table, rows[existingIdx]));
          } else {
            const row = { id: item.id || nextUuid(), created_at: new Date().toISOString(), ...item };
            rows.push(row);
            out.push(enrich(table, row));
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: out[0] || null, error: null };
        }
        return { data: out, error: null };
      }

      if (state.op === 'update') {
        const updated = [];
        for (let i = 0; i < rows.length; i += 1) {
          if (matches(rows[i])) {
            rows[i] = { ...rows[i], ...state.payload, updated_at: new Date().toISOString() };
            updated.push(enrich(table, rows[i]));
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: updated[0] || null, error: null };
        }
        return { data: updated, error: null };
      }

      const found = rows.filter(matches).map((r) => enrich(table, r));
      if (state.singleMode === 'single') {
        return found[0] ? { data: found[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'Not found' } };
      }
      if (state.singleMode === 'maybeSingle') {
        return { data: found[0] || null, error: null };
      }
      return { data: found, error: null, count: found.length };
    };

    const builder = {
      select() { return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
      upsert(payload, opts = {}) {
        state.op = 'upsert';
        state.payload = payload;
        state.onConflict = opts.onConflict || null;
        state.ignoreDuplicates = Boolean(opts.ignoreDuplicates);
        return builder;
      },
      update(payload) { state.op = 'update'; state.payload = payload; return builder; },
      eq(col, val) { state.filters.push({ type: 'eq', col, val }); return builder; },
      neq(col, val) { state.filters.push({ type: 'neq', col, val }); return builder; },
      ilike(col, val) { state.filters.push({ type: 'ilike', col, val }); return builder; },
      in(col, vals) { state.filters.push({ type: 'in', col, vals }); return builder; },
      not(col, op, valStr) {
        if (op === 'in') {
          const vals = valStr.replace(/[()"]/g, '').split(',').map((s) => s.trim());
          state.filters.push({ type: 'not_in', col, vals });
        }
        return builder;
      },
      order() { return builder; },
      range() { return builder; },
      limit() { return builder; },
      single() { state.singleMode = 'single'; return exec(); },
      maybeSingle() { state.singleMode = 'maybeSingle'; return exec(); },
      then(resolve, reject) { return exec().then(resolve, reject); },
    };
    return builder;
  }

  return {
    db,
    CITIZEN_A,
    CITIZEN_B,
    CITIZEN_C,
    CITIZEN_D,
    CITIZEN_E,
    from: (table) => makeBuilder(table),
    // Simulate pre-019 RPC behavior where only citizen_locations is checked, proving our fallback handles followed_locations seamlessly
    rpc: async (fnName, params) => {
      if (fnName === 'find_nearby_eligible_citizens') {
        return { data: null, error: { code: 'PGRST202', message: 'fallback to service' } };
      }
      if (fnName === 'find_followed_locations_within_radius') {
        return { data: null, error: { code: 'PGRST202', message: 'fallback to Haversine' } };
      }
      if (fnName === 'submit_community_verification_vote') {
        const loc = db.citizen_locations.find((l) => l.user_id === params.p_voter_user_id);
        if (!loc) return { data: null, error: { message: 'LOCATION_REQUIRED' } };
        return { data: null, error: { code: 'PGRST202', message: 'simulate fallback vote check' } };
      }
      return { data: null, error: { code: 'PGRST202', message: `Missing RPC ${fnName}` } };
    },
    auth: {
      getUser: async (token) => {
        const map = {
          'tok-a': { id: CITIZEN_A, email: 'a@kudla.in' },
          'tok-b': { id: CITIZEN_B, email: 'b@kudla.in' },
          'tok-c': { id: CITIZEN_C, email: 'c@kudla.in' },
          'tok-d': { id: CITIZEN_D, email: 'd@kudla.in' },
          'tok-e': { id: CITIZEN_E, email: 'e@kudla.in' },
          'tok-gov': { id: GOV_USER, email: 'gov@kudla.gov' },
        };
        const u = map[token];
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'Invalid token' } };
      },
    },
  };
}

function invokeApp(method, path, token, body = null) {
  return new Promise((resolve, reject) => {
    const rawBody = body ? Buffer.from(JSON.stringify(body), 'utf8') : Buffer.alloc(0);
    const req = new Readable({
      read() {
        if (rawBody.length > 0) this.push(rawBody);
        this.push(null);
      },
    });
    req.url = path;
    req.originalUrl = path;
    req.method = method;
    req.headers = {
      'content-type': 'application/json',
      'content-length': String(rawBody.length),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    const fakeSocket = new Duplex({ read() {}, write(_c, _e, cb) { cb(); } });
    fakeSocket.remoteAddress = '127.0.0.1';
    fakeSocket.setTimeout = () => {};
    fakeSocket.setNoDelay = () => {};
    fakeSocket.setKeepAlive = () => {};
    req.socket = fakeSocket;
    req.connection = fakeSocket;

    const chunks = [];
    const headers = {};
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
    res.getHeader = (k) => headers[k.toLowerCase()];
    res.removeHeader = (k) => { delete headers[k.toLowerCase()]; };
    res.writeHead = (code, h = {}) => { res.statusCode = code; Object.entries(h).forEach(([k, v]) => res.setHeader(k, v)); return res; };
    res.write = (c) => { if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; };
    res.end = (c) => {
      if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
      const txt = Buffer.concat(chunks).toString('utf8');
      try {
        resolve({ status: res.statusCode, json: txt ? JSON.parse(txt) : {} });
      } catch (err) {
        reject(err);
      }
      res.emit('finish');
    };
    app(req, res, (err) => { if (err) reject(err); });
  });
}

test('End-to-end citizen-to-citizen community verification notifications, multi-location targeting, backfill, and 2-citizen promotion', async (t) => {
  if (!supabaseAdmin) {
    t.skip('supabaseAdmin is null');
    return;
  }

  const mock = createVerificationWorkflowMock();
  const origFrom = supabaseAdmin.from.bind(supabaseAdmin);
  const origGetUser = supabaseAdmin.auth.getUser.bind(supabaseAdmin.auth);
  const origRpc = supabaseAdmin.rpc.bind(supabaseAdmin);

  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth.getUser = mock.auth.getUser;
  supabaseAdmin.rpc = mock.rpc;

  t.after(() => {
    supabaseAdmin.from = origFrom;
    supabaseAdmin.auth.getUser = origGetUser;
    supabaseAdmin.rpc = origRpc;
  });

  // 1. Citizen A submits new report near Bejai (12.8872, 74.8415)
  const submitRes = await invokeApp('POST', '/api/reports', 'tok-a', {
    category_id: '33333333-3333-4333-8333-333333333304',
    description: 'Major potable water pipeline burst near Bejai Church circle',
    severity_observation: 'high',
    latitude: 12.8872,
    longitude: 74.8415,
    locality: 'Bejai',
  });
  assert.equal(submitRes.status, 201);
  const issueId = submitRes.json.data.master_issue_id;
  assert.equal(submitRes.json.data.report.status, 'community_verification');

  // 2. Citizen B (GPS within 1km) receives 1 notification and sees report in Community Verification
  const notifsB = mock.db.notifications.filter((n) => n.user_id === mock.CITIZEN_B && n.related_issue_id === issueId);
  assert.equal(notifsB.length, 1, 'Citizen B receives 1 notification');
  assert.equal(notifsB[0].title, 'Community Verification Required');

  const reqsB = await invokeApp('GET', '/api/community-verification/requests', 'tok-b');
  assert.equal(reqsB.status, 200);
  assert.equal(reqsB.json.data.requests.length, 1);
  assert.equal(reqsB.json.data.requests[0].master_issue_id, issueId);

  // 3. Citizen C (2 matching followed_locations, no GPS) receives ONLY 1 deduplicated notification & sees report in Community Verification
  const notifsC = mock.db.notifications.filter((n) => n.user_id === mock.CITIZEN_C && n.related_issue_id === issueId);
  assert.equal(notifsC.length, 1, 'Citizen C with multiple followed locations receives 1 deduplicated notification');

  const reqsC = await invokeApp('GET', '/api/community-verification/requests', 'tok-c');
  assert.equal(reqsC.status, 200);
  assert.equal(reqsC.json.data.requests.length, 1);
  assert.equal(reqsC.json.data.requests[0].master_issue_id, issueId);

  // 4. Citizen A (reporter) gets NO verification request; Citizen D (outside 1km) gets NO notification & NO request & 403 on vote
  const reqsA = await invokeApp('GET', '/api/community-verification/requests', 'tok-a');
  assert.equal(reqsA.json.data.requests.length, 0, 'Original reporter excluded from verification requests');

  const notifsD = mock.db.notifications.filter((n) => n.user_id === mock.CITIZEN_D && n.related_issue_id === issueId);
  assert.equal(notifsD.length, 0, 'Citizen outside 1km receives no notification');
  const reqsD = await invokeApp('GET', '/api/community-verification/requests', 'tok-d');
  assert.equal(reqsD.json.data.requests.length, 0, 'Citizen outside 1km sees no verification request');

  const outsideVoteD = await invokeApp('POST', `/api/community-verification/requests/${issueId}/vote`, 'tok-d', {
    decision: 'APPROVE',
  });
  assert.equal(outsideVoteD.status, 403);

  // 5. Post-submission backfill: Citizen E enables location near Bejai AFTER report was submitted -> sees report immediately!
  const locUpdateE = await invokeApp('PUT', '/api/community-verification/location', 'tok-e', {
    latitude: 12.8880,
    longitude: 74.8420,
    accuracy_meters: 15,
    permission_status: 'granted',
  });
  assert.equal(locUpdateE.status, 200);
  const reqsE = await invokeApp('GET', '/api/community-verification/requests', 'tok-e');
  assert.equal(reqsE.status, 200);
  assert.equal(reqsE.json.data.requests.length, 1, 'Citizen updating GPS post-submission receives open 0/2 issue');
  const notifsE = mock.db.notifications.filter((n) => n.user_id === mock.CITIZEN_E && n.related_issue_id === issueId);
  assert.equal(notifsE.length, 1, 'Post-submission matched citizen receives 1 deduplicated notification');

  // 6. Citizen B confirms -> count updates 0/2 -> 1/2 (still community_verification, not yet eligible for gov review)
  const voteB = await invokeApp('POST', `/api/community-verification/requests/${issueId}/vote`, 'tok-b', {
    decision: 'APPROVE',
  });
  assert.equal(voteB.status, 201);
  assert.equal(voteB.json.data.vote.approval_count, 1);
  assert.equal(voteB.json.data.vote.just_forwarded, false);

  const govAfter1 = await invokeApp('GET', '/api/issues', 'tok-gov');
  const issAfter1 = govAfter1.json.data.issues.find((i) => i.id === issueId);
  assert.equal(issAfter1.community_approval_count, 1);
  assert.equal(issAfter1.eligible_for_government_review, false);

  // 7. Citizen C (via followed_locations) confirms -> count updates 1/2 -> 2/2, promoted & reflected in Gov Dashboard!
  const voteC = await invokeApp('POST', `/api/community-verification/requests/${issueId}/vote`, 'tok-c', {
    decision: 'APPROVE',
  });
  assert.equal(voteC.status, 201);
  assert.equal(voteC.json.data.vote.approval_count, 2);
  assert.equal(voteC.json.data.vote.just_forwarded, true);
  assert.equal(voteC.json.data.vote.issue_status, 'under_analysis');

  const govAfter2 = await invokeApp('GET', '/api/issues', 'tok-gov');
  const issAfter2 = govAfter2.json.data.issues.find((i) => i.id === issueId);
  assert.equal(issAfter2.community_approval_count, 2);
  assert.equal(issAfter2.status, 'under_analysis');
  assert.equal(issAfter2.verification_status, 'community_verified');
  assert.equal(issAfter2.eligible_for_government_review, true);

  // 8. Duplicate vote (Citizen B) and self-vote (Citizen A) are rejected cleanly
  const dupVoteB = await invokeApp('POST', `/api/community-verification/requests/${issueId}/vote`, 'tok-b', {
    decision: 'APPROVE',
  });
  assert.equal(dupVoteB.status, 409);

  const selfVoteA = await invokeApp('POST', `/api/community-verification/requests/${issueId}/vote`, 'tok-a', {
    decision: 'APPROVE',
  });
  assert.equal(selfVoteA.status, 403);
});
