import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import { createAndDispatchNotification } from '../src/services/notificationService.js';
import app from '../src/app.js';

function createRealtimeSyncMock() {
  let seq = 8000;
  const nextUuid = () => {
    seq += 1;
    return `00000000-0000-4000-9100-${String(seq).padStart(12, '0')}`;
  };

  const db = {
    profiles: [
      { id: 'aaaa0001-0000-4000-8000-000000000001', email: 'c1@kudla.in', full_name: 'Citizen A', role: 'citizen', account_status: 'active' },
      { id: 'aaaa0002-0000-4000-8000-000000000002', email: 'c2@kudla.in', full_name: 'Citizen B', role: 'citizen', account_status: 'active' },
      { id: 'aaaa0003-0000-4000-8000-000000000003', email: 'c3@kudla.in', full_name: 'Citizen C', role: 'citizen', account_status: 'active' },
      { id: 'bbbb0001-0000-4000-8000-000000000001', email: 'gov@kudla.gov', full_name: 'Gov Officer', role: 'department_officer', account_status: 'active' },
    ],
    issue_categories: [
      { id: '33333333-3333-4333-8333-333333333301', slug: 'roads-potholes', name: 'Roads and potholes', default_department_id: '11111111-1111-4111-8111-111111111101' },
    ],
    departments: [
      { id: '11111111-1111-4111-8111-111111111101', name: 'Roads & Public Works', code: 'DEPT-ROADS' },
    ],
    jurisdictions: [
      { id: '22222222-2222-4222-8222-222222222201', name: 'Hampankatta Central Ward', code: 'WARD-39', authority_name: 'MCC', center_lat: 12.8704, center_lng: 74.8436, locality_names: ['Hampankatta'] },
    ],
    highway_corridors: [],
    department_jurisdiction_map: [],
    master_issues: [],
    reports: [],
    issue_reports: [],
    report_media: [],
    evidence_analysis: [],
    risk_assessments: [],
    scoring_configurations: [{ id: 'sc-1', version: 'DEMO-v1', is_active: true }],
    scoring_criteria: [],
    community_validations: [],
    inspections: [],
    work_orders: [],
    notifications: [],
    audit_logs: [],
    routing_records: [],
    followed_locations: [],
    citizen_locations: [
      { user_id: 'aaaa0002-0000-4000-8000-000000000002', latitude: 12.8708, longitude: 74.8438, permission_status: 'granted', captured_at: new Date().toISOString() },
      { user_id: 'aaaa0003-0000-4000-8000-000000000003', latitude: 12.8709, longitude: 74.8439, permission_status: 'granted', captured_at: new Date().toISOString() },
    ],
    community_verification_requests: [],
    community_verification_votes: [],
    fcm_device_tokens: [],
  };

  function enrich(table, row) {
    if (!row) return row;
    const copy = { ...row };
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.jurisdiction = db.jurisdictions.find((j) => j.id === row.jurisdiction_id) || null;
      copy.media = db.report_media.filter((m) => m.master_issue_id === row.id);
    }
    if (table === 'reports') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.master_issue = row.master_issue_id ? enrich('master_issues', db.master_issues.find((m) => m.id === row.master_issue_id)) : null;
      copy.media = db.report_media.filter((m) => m.report_id === row.id);
      copy.evidence_analysis = db.evidence_analysis.filter((e) => e.report_id === row.id);
    }
    return copy;
  }

  function makeBuilder(table) {
    const state = { filters: [], op: 'select', payload: null, singleMode: null };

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
        const inserted = [];
        for (const item of items) {
          const existingIdx = rows.findIndex(
            (r) =>
              (item.master_issue_id && item.citizen_user_id && r.master_issue_id === item.master_issue_id && r.citizen_user_id === item.citizen_user_id) ||
              (item.id && r.id === item.id)
          );
          if (existingIdx >= 0) {
            rows[existingIdx] = { ...rows[existingIdx], ...item };
            inserted.push(enrich(table, rows[existingIdx]));
          } else {
            const row = { id: item.id || nextUuid(), created_at: new Date().toISOString(), ...item };
            rows.push(row);
            inserted.push(enrich(table, row));
          }
        }
        return { data: inserted, error: null };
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
      upsert(payload) { state.op = 'upsert'; state.payload = payload; return builder; },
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
    from: (table) => makeBuilder(table),
    rpc: async (fnName, params) => {
      if (fnName === 'find_nearby_eligible_citizens') {
        const list = db.citizen_locations
          .filter((l) => l.user_id !== params.p_reporter_id)
          .map((l) => ({ user_id: l.user_id, distance_meters: 150, captured_at: l.captured_at }));
        return { data: list, error: null };
      }
      if (fnName === 'submit_community_verification_vote') {
        const issue = db.master_issues.find((m) => m.id === params.p_master_issue_id);
        if (!issue) return { data: null, error: { message: 'ISSUE_NOT_FOUND' } };
        if (issue.primary_reporter_id === params.p_voter_user_id) {
          return { data: null, error: { message: 'SELF_VOTE_FORBIDDEN' } };
        }
        const already = db.community_verification_votes.find(
          (v) => v.master_issue_id === params.p_master_issue_id && v.voter_user_id === params.p_voter_user_id
        );
        if (already) return { data: null, error: { message: 'DUPLICATE_VOTE' } };

        const voteId = nextUuid();
        db.community_verification_votes.push({
          id: voteId,
          master_issue_id: params.p_master_issue_id,
          voter_user_id: params.p_voter_user_id,
          decision: params.p_decision,
          created_at: new Date().toISOString(),
        });

        const approvals = db.community_verification_votes.filter(
          (v) => v.master_issue_id === params.p_master_issue_id && v.decision === 'APPROVE'
        ).length;
        const rejections = db.community_verification_votes.filter(
          (v) => v.master_issue_id === params.p_master_issue_id && v.decision === 'REJECT'
        ).length;

        const prevStatus = issue.status;
        issue.community_approval_count = approvals;
        issue.community_rejection_count = rejections;
        const justForwarded = approvals >= 2 && prevStatus === 'community_verification';
        if (justForwarded) {
          issue.status = 'under_analysis';
          issue.verification_status = 'community_verified';
          issue.community_verified_at = new Date().toISOString();
          issue.forwarded_to_government_at = new Date().toISOString();
        }

        return {
          data: [
            {
              vote_id: voteId,
              approval_count: approvals,
              rejection_count: rejections,
              just_forwarded: justForwarded,
              issue_status: issue.status,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: { code: 'PGRST202', message: `Could not find function ${fnName}` } };
    },
    auth: {
      getUser: async (token) => {
        const map = {
          'tok-c1': { id: 'aaaa0001-0000-4000-8000-000000000001', email: 'c1@kudla.in' },
          'tok-c2': { id: 'aaaa0002-0000-4000-8000-000000000002', email: 'c2@kudla.in' },
          'tok-c3': { id: 'aaaa0003-0000-4000-8000-000000000003', email: 'c3@kudla.in' },
          'tok-gov': { id: 'bbbb0001-0000-4000-8000-000000000001', email: 'gov@kudla.gov' },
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

test('Real-time 2-distinct-citizen verification & notification lifecycle (Tests A through E)', async (t) => {
  if (!supabaseAdmin) {
    t.skip('supabaseAdmin is null');
    return;
  }

  const mock = createRealtimeSyncMock();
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

  // Test A: Citizen A submits new infrastructure report -> visible immediately in Incoming Reports (0/2), official notified once
  const submitRes = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole outside Hampankatta market entrance',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(submitRes.status, 201);
  const masterIssueId = submitRes.json.data.master_issue_id;
  assert.ok(masterIssueId);

  const govListA = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govListA.status, 200);
  const issueA = govListA.json.data.issues.find((i) => i.id === masterIssueId);
  assert.ok(issueA, 'Submitted report appears immediately in Government Incoming Reports');
  assert.equal(issueA.community_approval_count, 0);
  assert.equal(issueA.distinct_citizen_confirmations, 1);
  assert.equal(issueA.eligible_for_government_review, false);

  const govNotifsAfterA = mock.db.notifications.filter((n) => n.user_id === 'bbbb0001-0000-4000-8000-000000000001');
  assert.equal(govNotifsAfterA.length, 1, 'Official receives exactly 1 new-report notification');
  assert.match(govNotifsAfterA[0].title, /New Citizen Report/);

  // Test B: Citizen B confirms -> count updates 0/2 -> 1/2 across Incoming Reports, Detail, Intelligence Queue; still awaiting 2nd confirmation
  const voteB = await invokeApp('POST', `/api/community-verification/requests/${masterIssueId}/vote`, 'tok-c2', {
    decision: 'APPROVE',
  });
  assert.equal(voteB.status, 201);
  assert.equal(voteB.json.data.vote.approval_count, 1);
  assert.equal(voteB.json.data.vote.just_forwarded, false);

  const govListB = await invokeApp('GET', '/api/issues', 'tok-gov');
  const issueB = govListB.json.data.issues.find((i) => i.id === masterIssueId);
  assert.equal(issueB.community_approval_count, 1);
  assert.equal(issueB.eligible_for_government_review, false);

  const detailB = await invokeApp('GET', `/api/issues/${masterIssueId}`, 'tok-gov');
  assert.equal(detailB.status, 200);
  assert.equal(detailB.json.data.issue.community_approval_count, 1);
  assert.equal(detailB.json.data.issue.eligible_for_government_review, false);

  const queueB = await invokeApp('GET', '/api/intelligence/queue', 'tok-gov');
  assert.equal(queueB.status, 200);
  const queueItemB = queueB.json.data.queue.find((i) => i.id === masterIssueId);
  assert.equal(queueItemB.community_approval_count, 1);
  assert.equal(queueItemB.eligible_for_government_review, false);

  const reporterNotifsB = mock.db.notifications.filter((n) => n.user_id === 'aaaa0001-0000-4000-8000-000000000001');
  const progressNotifsB = reporterNotifsB.filter((n) => /1\/2/.test(n.title));
  assert.equal(progressNotifsB.length, 1, 'Citizen A receives 1/2 progress notification');

  // Test C: Citizen C confirms -> count reaches 2/2, status transitions to under_analysis / community_verified, official can verify
  const voteC = await invokeApp('POST', `/api/community-verification/requests/${masterIssueId}/vote`, 'tok-c3', {
    decision: 'APPROVE',
  });
  assert.equal(voteC.status, 201);
  assert.equal(voteC.json.data.vote.approval_count, 2);
  assert.equal(voteC.json.data.vote.just_forwarded, true);
  assert.equal(voteC.json.data.vote.issue_status, 'under_analysis');

  const govListC = await invokeApp('GET', '/api/issues', 'tok-gov');
  const issueC = govListC.json.data.issues.find((i) => i.id === masterIssueId);
  assert.equal(issueC.community_approval_count, 2);
  assert.equal(issueC.eligible_for_government_review, true);
  assert.equal(issueC.status, 'under_analysis');

  const verifyC = await invokeApp('POST', `/api/issues/${masterIssueId}/verify`, 'tok-gov', { decision: 'verify' });
  assert.equal(verifyC.status, 200);
  assert.equal(verifyC.json.data.issue.status, 'verified');

  // Test D: Duplicate confirmation (Citizen B again) & self-confirmation (Citizen A) are rejected cleanly
  const dupVoteB = await invokeApp('POST', `/api/community-verification/requests/${masterIssueId}/vote`, 'tok-c2', {
    decision: 'APPROVE',
  });
  assert.equal(dupVoteB.status, 409);

  const selfVoteA = await invokeApp('POST', `/api/community-verification/requests/${masterIssueId}/vote`, 'tok-c1', {
    decision: 'APPROVE',
  });
  assert.equal(selfVoteA.status, 403);

  assert.equal(mock.db.community_verification_votes.length, 2, 'Only 2 valid independent approval votes stored');

  // Test E: Notification deduplication prevents duplicate alert inserts for the same user, issue & title
  const firstAlert = await createAndDispatchNotification(
    mock,
    {
      user_id: 'bbbb0001-0000-4000-8000-000000000001',
      title: 'Issue Verified by Community (Test Dedupe)',
      message: 'Alert 1',
      type: 'government_forwarded',
      related_issue_id: masterIssueId,
      event_key: `cv_forwarded_${masterIssueId}`,
    },
    { dedupeByIssueAndTitle: true }
  );
  const secondAlert = await createAndDispatchNotification(
    mock,
    {
      user_id: 'bbbb0001-0000-4000-8000-000000000001',
      title: 'Issue Verified by Community (Test Dedupe)',
      message: 'Alert 1 duplicate',
      type: 'government_forwarded',
      related_issue_id: masterIssueId,
      event_key: `cv_forwarded_${masterIssueId}`,
    },
    { dedupeByIssueAndTitle: true }
  );
  assert.ok(firstAlert.notification?.id);
  assert.equal(secondAlert.notification, null);
  assert.equal(secondAlert.push?.reason, 'duplicate_notification');
});
