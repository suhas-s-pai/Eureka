import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';

function createReportFlowMock(options = {}) {
  let seq = 6000;
  const nextUuid = () => {
    seq += 1;
    return `00000000-0000-4000-9000-${String(seq).padStart(12, '0')}`;
  };

  const db = {
    profiles: [
      { id: 'aaaa0001-0000-4000-8000-000000000001', email: 'c1@kudla.in', full_name: 'Citizen One', role: 'citizen', account_status: 'active' },
      { id: 'aaaa0002-0000-4000-8000-000000000002', email: 'c2@kudla.in', full_name: 'Citizen Two', role: 'citizen', account_status: 'active' },
      { id: 'aaaa0003-0000-4000-8000-000000000003', email: 'c3@kudla.in', full_name: 'Citizen Three', role: 'citizen', account_status: 'active' },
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
    reports: [
      // Pre-existing standalone report with master_issue_id: null (not yet consolidated)
      {
        id: '99990001-0000-4000-8000-000000000001',
        report_code: 'RPT-LEGACY-1',
        reporter_id: 'aaaa0001-0000-4000-8000-000000000001',
        reporter_role: 'citizen',
        category_id: '33333333-3333-4333-8333-333333333301',
        description: 'Standalone single report awaiting consolidation',
        latitude: 12.871,
        longitude: 74.844,
        locality: 'Hampankatta',
        master_issue_id: null,
        status: 'community_verification',
        verification_status: 'pending',
        created_at: new Date().toISOString(),
      },
    ],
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
    citizen_locations: [],
    community_verification_requests: [],
    community_verification_votes: [],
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
    const state = { filters: [], op: 'select', payload: null, singleMode: null, selectCols: null };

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
        if (typeof options.onInsert === 'function') {
          const customErr = options.onInsert(table, state.payload);
          if (customErr) return { data: null, error: customErr };
        }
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

      if (state.op === 'update') {
        if (typeof options.onUpdate === 'function') {
          const customErr = options.onUpdate(table, state.payload, state.filters);
          if (customErr) return { data: null, error: customErr };
        }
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

      if (typeof options.onSelect === 'function') {
        const customErr = options.onSelect(table, state.filters, state.selectCols);
        if (customErr) return { data: null, error: customErr };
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
      select(cols) { state.selectCols = cols || '*'; return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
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
      if (typeof options.onRpc === 'function') {
        return options.onRpc(fnName, params, db);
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

test('Citizen report details and 2-distinct-citizen threshold work end-to-end (A through E)', async (t) => {
  if (!supabaseAdmin) {
    t.skip('supabaseAdmin is null');
    return;
  }

  const mock = createReportFlowMock();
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

  // Standalone legacy report with master_issue_id = null is still viewable without 404
  const legacyRptRes = await invokeApp('GET', '/api/reports/99990001-0000-4000-8000-000000000001', 'tok-c1');
  assert.equal(legacyRptRes.status, 200);
  assert.equal(legacyRptRes.json.data.report.report_code, 'RPT-LEGACY-1');

  const legacyViaIssuesRes = await invokeApp('GET', '/api/issues/99990001-0000-4000-8000-000000000001', 'tok-c1');
  assert.equal(legacyViaIssuesRes.status, 200);
  assert.equal(legacyViaIssuesRes.json.data.report.report_code, 'RPT-LEGACY-1');
  assert.equal(legacyViaIssuesRes.json.data.issue, null);

  // A. First citizen submits a pothole report
  const submit1 = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(submit1.status, 201);
  assert.equal(submit1.json.data.distinct_citizen_confirmations, 1);
  assert.equal(submit1.json.data.forwarded_to_government, false);
  const rpt1Id = submit1.json.data.report.id;
  const masterId = submit1.json.data.master_issue_id;

  // Citizen 1 can view their own report via /api/reports/:id AND /api/issues/:id
  const view1Rpt = await invokeApp('GET', `/api/reports/${rpt1Id}`, 'tok-c1');
  assert.equal(view1Rpt.status, 200);
  assert.equal(view1Rpt.json.data.report.id, rpt1Id);

  const view1Issue = await invokeApp('GET', `/api/issues/${masterId}`, 'tok-c1');
  assert.equal(view1Issue.status, 200);
  assert.equal(view1Issue.json.data.issue.status, 'community_verification');

  // Same citizen submitting again does NOT trigger government forwarding
  const submit1Again = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.87041,
    longitude: 74.84361,
    locality: 'Hampankatta',
  });
  assert.equal(submit1Again.status, 201);
  assert.equal(submit1Again.json.data.consolidated_into_existing, true);
  assert.equal(submit1Again.json.data.distinct_citizen_confirmations, 1);
  assert.equal(submit1Again.json.data.forwarded_to_government, false);

  // E (before threshold): Government Incoming Reports CAN view the unconfirmed incident, but it is NOT eligible for forwarding/verification yet
  const govBefore = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govBefore.status, 200);
  assert.equal(govBefore.json.data.issues.length, 1);
  assert.equal(govBefore.json.data.issues[0].status, 'community_verification');
  assert.equal(govBefore.json.data.issues[0].report_count, 2);
  assert.equal(govBefore.json.data.issues[0].distinct_citizen_confirmations, 1);
  assert.equal(govBefore.json.data.issues[0].eligible_for_government_review, false);
  assert.equal(govBefore.json.data.issues[0].forwarded_to_government_at, null);

  // Attempting government verification before 2 distinct citizens is blocked
  const earlyVerify = await invokeApp('POST', `/api/issues/${masterId}/verify`, 'tok-gov', { decision: 'verify' });
  assert.equal(earlyVerify.status, 400);

  // B & C. Second DISTINCT citizen reports the same incident -> consolidated & forwarded
  const submit2 = await invokeApp('POST', '/api/reports', 'tok-c2', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'critical',
    latitude: 12.87042,
    longitude: 74.84362,
    locality: 'Hampankatta',
  });
  assert.equal(submit2.status, 201);
  assert.equal(submit2.json.data.consolidated_into_existing, true);
  assert.equal(submit2.json.data.master_issue_id, masterId);
  assert.equal(submit2.json.data.distinct_citizen_confirmations, 2);
  assert.equal(submit2.json.data.forwarded_to_government, true);
  assert.equal(mock.db.master_issues.length, 1); // No duplicate master issues created
  assert.equal(mock.db.master_issues[0].status, 'under_analysis');
  assert.ok(mock.db.master_issues[0].forwarded_to_government_at);
  assert.ok(mock.db.master_issues[0].community_verified_at);

  const linkedReports = mock.db.reports.filter((r) => r.master_issue_id === masterId);
  assert.equal(linkedReports.length, 3);
  assert.ok(linkedReports.every((r) => r.status === 'under_analysis'));

  const rpt2Id = submit2.json.data.report.id;

  // D. Both citizens can view their own submissions; unrelated Citizen 3 is forbidden (403)
  const viewC1 = await invokeApp('GET', `/api/reports/${rpt1Id}`, 'tok-c1');
  const viewC2 = await invokeApp('GET', `/api/reports/${rpt2Id}`, 'tok-c2');
  const viewC3 = await invokeApp('GET', `/api/reports/${rpt1Id}`, 'tok-c3');
  assert.equal(viewC1.status, 200);
  assert.equal(viewC2.status, 200);
  assert.equal(viewC3.status, 403);

  // E (after threshold): Government sees consolidated incident as eligible and under_analysis
  const govAfter = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govAfter.status, 200);
  assert.equal(govAfter.json.data.issues.length, 1);
  assert.equal(govAfter.json.data.issues[0].id, masterId);
  assert.equal(govAfter.json.data.issues[0].status, 'under_analysis');
  assert.equal(govAfter.json.data.issues[0].distinct_citizen_confirmations, 2);
  assert.equal(govAfter.json.data.issues[0].eligible_for_government_review, true);
});

test('POST /api/reports 42703 missing-column fallback preserves community_verification and blocks single report from gov queue', async () => {
  const mock = createReportFlowMock({
    onInsert(table, payload) {
      if (table === 'master_issues' && Object.prototype.hasOwnProperty.call(payload, 'highway_corridor_id')) {
        return { code: '42703', message: 'column "highway_corridor_id" of relation "master_issues" does not exist' };
      }
      if (table === 'reports' && Object.prototype.hasOwnProperty.call(payload, 'gps_accuracy_meters')) {
        return { code: '42703', message: 'column "gps_accuracy_meters" of relation "reports" does not exist' };
      }
      return null;
    },
  });
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth.getUser = mock.auth.getUser;
  supabaseAdmin.rpc = mock.rpc;

  const submit1 = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(submit1.status, 201);
  assert.equal(submit1.json.data.distinct_citizen_confirmations, 1);
  assert.equal(submit1.json.data.forwarded_to_government, false);
  assert.equal(mock.db.master_issues.length, 1);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');
  assert.equal(mock.db.master_issues[0].verification_status, 'community_verification');
  assert.equal(submit1.json.data.report.status, 'community_verification');

  const govBefore = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govBefore.status, 200);
  assert.equal(govBefore.json.data.issues.length, 1);
  assert.equal(govBefore.json.data.issues[0].status, 'community_verification');
  assert.equal(govBefore.json.data.issues[0].distinct_citizen_confirmations, 1);
  assert.equal(govBefore.json.data.issues[0].eligible_for_government_review, false);
});

test('POST /api/reports PGRST204 schema-cache fallback handles missing highway_corridor_id and preserves community_verification', async () => {
  const mock = createReportFlowMock({
    onInsert(table, payload) {
      if (table === 'master_issues' && Object.prototype.hasOwnProperty.call(payload, 'highway_corridor_id')) {
        return {
          code: 'PGRST204',
          message: "Could not find the 'highway_corridor_id' column of 'master_issues' in the schema cache",
        };
      }
      if (table === 'reports' && Object.prototype.hasOwnProperty.call(payload, 'gps_accuracy_meters')) {
        return {
          code: 'PGRST204',
          message: "Could not find the 'gps_accuracy_meters' column of 'reports' in the schema cache",
        };
      }
      return null;
    },
  });
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth.getUser = mock.auth.getUser;
  supabaseAdmin.rpc = mock.rpc;

  const submit1 = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(submit1.status, 201);
  assert.equal(mock.db.master_issues.length, 1);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');
  assert.equal(mock.db.master_issues[0].verification_status, 'community_verification');
  assert.equal(mock.db.master_issues[0].primary_reporter_id, 'aaaa0001-0000-4000-8000-000000000001');
  assert.equal(submit1.json.data.report.status, 'community_verification');
});

test('POST /api/reports fails safely with 503 when master_issues rejects community_verification (23514)', async () => {
  const mock = createReportFlowMock({
    onInsert(table, payload) {
      if (table === 'master_issues' && payload.status === 'community_verification') {
        return { code: '23514', message: 'new row for relation "master_issues" violates check constraint "master_issues_status_check"' };
      }
      return null;
    },
  });
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth.getUser = mock.auth.getUser;
  supabaseAdmin.rpc = mock.rpc;

  const submit1 = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(submit1.status, 503);
  assert.equal(submit1.json.success, false);
  assert.match(submit1.json.message, /two-citizen confirmation rule/i);
  assert.equal(mock.db.master_issues.length, 0);

  const govAfter = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govAfter.status, 200);
  assert.equal(govAfter.json.data.issues.length, 0);
});

test('POST /api/reports fails safely with 503 when reports rejects community_verification (23514)', async () => {
  const mock = createReportFlowMock({
    onInsert(table, payload) {
      if (table === 'reports' && payload.status === 'community_verification') {
        return { code: '23514', message: 'new row for relation "reports" violates check constraint "reports_status_check"' };
      }
      return null;
    },
  });
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth.getUser = mock.auth.getUser;
  supabaseAdmin.rpc = mock.rpc;

  const submit1 = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(submit1.status, 503);
  assert.equal(submit1.json.success, false);
  assert.match(submit1.json.message, /two-citizen confirmation rule/i);
  assert.equal(mock.db.reports.some((r) => r.status === 'under_analysis'), false);

  const govAfter = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govAfter.status, 200);
  assert.equal(govAfter.json.data.issues.length, 1);
  assert.equal(govAfter.json.data.issues[0].status, 'community_verification');
  assert.equal(govAfter.json.data.issues[0].eligible_for_government_review, false);
});

test('POST /api/reports fails safely when threshold confirmation query errors (never treats as 0)', async (t) => {
  const mock = createReportFlowMock({
    onSelect(table, _filters, selectCols) {
      if (table === 'reports' && selectCols === 'id, reporter_id') {
        return { code: 'XX000', message: 'simulated threshold count query failure' };
      }
      return null;
    },
  });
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

  const res = await invokeApp('POST', '/api/reports', 'tok-c1', {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  });
  assert.equal(res.status, 500);
  assert.equal(res.json.success, false);
  assert.match(res.json.message, /Failed to evaluate distinct citizen confirmations/i);
});

test('POST /api/reports reports failure (not success) on master_issues promotion DB error', async (t) => {
  const mock = createReportFlowMock({
    onUpdate(table, payload) {
      if (table === 'master_issues' && payload.status === 'under_analysis') {
        return { code: '23514', message: 'simulated promotion constraint failure on master_issues' };
      }
      return null;
    },
  });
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

  const payload = {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  };

  // First citizen stays in community_verification
  const r1 = await invokeApp('POST', '/api/reports', 'tok-c1', payload);
  assert.equal(r1.status, 201);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');

  // Same citizen repeat stays in community_verification
  const r1b = await invokeApp('POST', '/api/reports', 'tok-c1', payload);
  assert.equal(r1b.status, 201);
  assert.equal(r1b.json.data.distinct_citizen_confirmations, 1);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');

  // Second distinct citizen hits promotion error -> must fail loudly, not return 201
  const r2 = await invokeApp('POST', '/api/reports', 'tok-c2', payload);
  assert.equal(r2.status, 500);
  assert.equal(r2.json.success, false);
  assert.match(r2.json.message, /Failed to promote master issue/i);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');
  assert.equal(mock.db.master_issues[0].forwarded_to_government_at, null);

  const govRes = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govRes.status, 200);
  assert.equal(govRes.json.data.issues.length, 1);
  assert.equal(govRes.json.data.issues[0].status, 'community_verification');
  assert.equal(govRes.json.data.issues[0].forwarded_to_government_at, null);
});

test('POST /api/reports rolls back master_issues and returns failure when linked reports status update fails', async (t) => {
  const mock = createReportFlowMock({
    onUpdate(table, payload) {
      if (table === 'reports' && payload.status === 'under_analysis') {
        return { code: 'XX001', message: 'simulated linked reports update failure' };
      }
      return null;
    },
  });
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

  const payload = {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  };

  const r1 = await invokeApp('POST', '/api/reports', 'tok-c1', payload);
  assert.equal(r1.status, 201);
  const masterId = r1.json.data.master_issue_id;

  const r2 = await invokeApp('POST', '/api/reports', 'tok-c2', payload);
  assert.equal(r2.status, 500);
  assert.equal(r2.json.success, false);
  assert.match(r2.json.message, /Failed to update linked citizen reports/i);

  // Verify zero partial state: master_issue was rolled back to community_verification
  assert.equal(mock.db.master_issues[0].status, 'community_verification');
  assert.equal(mock.db.master_issues[0].verification_status, 'community_verification');
  assert.equal(mock.db.master_issues[0].community_verified_at, null);
  assert.equal(mock.db.master_issues[0].forwarded_to_government_at, null);

  const linkedReports = mock.db.reports.filter((r) => r.master_issue_id === masterId);
  assert.ok(linkedReports.every((r) => r.status === 'community_verification'));

  const govRes = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govRes.status, 200);
  assert.equal(govRes.json.data.issues.length, 1);
  assert.equal(govRes.json.data.issues[0].status, 'community_verification');
  assert.equal(govRes.json.data.issues[0].forwarded_to_government_at, null);
});

test('POST /api/reports uses atomic RPC promotion when available and fails loudly if RPC errors', async (t) => {
  let failRpc = false;
  const mock = createReportFlowMock({
    onRpc(fnName, params, db) {
      if (fnName !== 'promote_master_issue_if_confirmed') {
        return { data: null, error: { code: 'PGRST202', message: 'not found' } };
      }
      if (failRpc) {
        return { data: null, error: { code: 'XX002', message: 'atomic rpc failure' } };
      }
      const mi = db.master_issues.find((m) => m.id === params.p_master_issue_id);
      const distinct = new Set(
        db.reports.filter((r) => r.master_issue_id === params.p_master_issue_id && r.reporter_id).map((r) => r.reporter_id)
      ).size;
      if (mi && mi.status === 'community_verification' && distinct >= 2) {
        mi.status = 'under_analysis';
        mi.verification_status = 'unverified';
        mi.community_verified_at = params.p_promoted_at;
        mi.forwarded_to_government_at = params.p_promoted_at;
        db.reports.forEach((r) => {
          if (r.master_issue_id === params.p_master_issue_id && r.status === 'community_verification') {
            r.status = 'under_analysis';
          }
        });
        return { data: [{ promoted: true, already_forwarded: true, distinct_citizen_count: distinct, master_status: 'under_analysis' }], error: null };
      }
      return { data: [{ promoted: false, already_forwarded: false, distinct_citizen_count: distinct, master_status: mi?.status }], error: null };
    },
  });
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

  const payload = {
    category_id: '33333333-3333-4333-8333-333333333301',
    description: 'Deep pothole near Hampankatta signal causing two-wheeler skids',
    severity_observation: 'high',
    latitude: 12.8704,
    longitude: 74.8436,
    locality: 'Hampankatta',
  };

  const r1 = await invokeApp('POST', '/api/reports', 'tok-c1', payload);
  assert.equal(r1.status, 201);
  const masterId = r1.json.data.master_issue_id;

  // Same citizen repeats -> still community_verification
  const r1b = await invokeApp('POST', '/api/reports', 'tok-c1', payload);
  assert.equal(r1b.status, 201);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');

  // If RPC errors, API must fail (500), not fall back or return success
  failRpc = true;
  const r2Fail = await invokeApp('POST', '/api/reports', 'tok-c2', payload);
  assert.equal(r2Fail.status, 500);
  assert.equal(r2Fail.json.success, false);
  assert.match(r2Fail.json.message, /Failed to promote confirmed incident/i);
  assert.equal(mock.db.master_issues[0].status, 'community_verification');

  // Next distinct citizen succeeds atomically via RPC
  failRpc = false;
  const r3Ok = await invokeApp('POST', '/api/reports', 'tok-c3', payload);
  assert.equal(r3Ok.status, 201);
  assert.equal(r3Ok.json.data.forwarded_to_government, true);
  assert.equal(mock.db.master_issues[0].status, 'under_analysis');
  assert.ok(mock.db.reports.filter((r) => r.master_issue_id === masterId).every((r) => r.status === 'under_analysis'));
});

test('GET /api/issues returns both KD-1005 (3 submissions, 2 distinct -> eligible) and KD-1008 (2 submissions, 1 distinct -> not eligible)', async (t) => {
  const mock = createReportFlowMock();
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

  const kd1005Id = 'ffc029cc-baf8-46a8-8eae-64f6102fc1b2';
  const kd1008Id = 'a002923a-8ae1-4f23-b75a-243cc1ae4ebb';

  mock.db.master_issues.push(
    {
      id: kd1005Id,
      issue_code: 'KD-1005',
      title: 'Garbage overflow — Hampankatta',
      category_id: '33333333-3333-4333-8333-333333333301',
      department_id: '11111111-1111-4111-8111-111111111101',
      jurisdiction_id: '22222222-2222-4222-8222-222222222201',
      locality: 'Hampankatta',
      status: 'community_verification',
      verification_status: 'community_verification',
      priority_level: 'medium',
      risk_score: 48.4,
      report_count: 3,
      forwarded_to_government_at: null,
      created_at: new Date().toISOString(),
    },
    {
      id: kd1008Id,
      issue_code: 'KD-1008',
      title: 'Drainage blockage — Hampankatta',
      category_id: '33333333-3333-4333-8333-333333333301',
      department_id: '11111111-1111-4111-8111-111111111101',
      jurisdiction_id: '22222222-2222-4222-8222-222222222201',
      locality: 'Hampankatta',
      status: 'community_verification',
      verification_status: 'community_verification',
      priority_level: 'medium',
      risk_score: 54.3,
      report_count: 2,
      forwarded_to_government_at: null,
      created_at: new Date().toISOString(),
    }
  );

  // KD-1005: 3 submissions from 2 distinct citizens
  mock.db.reports.push(
    { id: 'r-1005-1', report_code: 'RPT-5002', reporter_id: 'aaaa0001-0000-4000-8000-000000000001', master_issue_id: kd1005Id, status: 'community_verification', created_at: new Date().toISOString() },
    { id: 'r-1005-2', report_code: 'RPT-5006', reporter_id: 'aaaa0001-0000-4000-8000-000000000001', master_issue_id: kd1005Id, status: 'community_verification', created_at: new Date().toISOString() },
    { id: 'r-1005-3', report_code: 'RPT-5008', reporter_id: 'aaaa0002-0000-4000-8000-000000000002', master_issue_id: kd1005Id, status: 'community_verification', created_at: new Date().toISOString() },
    // KD-1008: 2 submissions from 1 distinct citizen (repeat)
    { id: 'r-1008-1', report_code: 'RPT-5005', reporter_id: 'aaaa0002-0000-4000-8000-000000000002', master_issue_id: kd1008Id, status: 'community_verification', created_at: new Date().toISOString() },
    { id: 'r-1008-2', report_code: 'RPT-5007', reporter_id: 'aaaa0002-0000-4000-8000-000000000002', master_issue_id: kd1008Id, status: 'community_verification', created_at: new Date().toISOString() }
  );

  const govRes = await invokeApp('GET', '/api/issues', 'tok-gov');
  assert.equal(govRes.status, 200);
  const issues = govRes.json.data.issues;
  const kd1005 = issues.find((i) => i.issue_code === 'KD-1005');
  const kd1008 = issues.find((i) => i.issue_code === 'KD-1008');

  assert.ok(kd1005, 'KD-1005 should appear in Incoming Reports');
  assert.ok(kd1008, 'KD-1008 should appear in Incoming Reports');

  assert.equal(kd1005.report_count, 3);
  assert.equal(kd1005.distinct_citizen_confirmations, 2);
  assert.equal(kd1005.eligible_for_government_review, true);
  assert.equal(kd1005.reports, undefined); // Never expose raw individual reports in list

  assert.equal(kd1008.report_count, 2);
  assert.equal(kd1008.distinct_citizen_confirmations, 1);
  assert.equal(kd1008.eligible_for_government_review, false);
  assert.equal(kd1008.reports, undefined);

  // Filter by status=community_verification preserves pagination and filters
  const filteredRes = await invokeApp('GET', '/api/issues?status=community_verification', 'tok-gov');
  assert.equal(filteredRes.status, 200);
  assert.equal(filteredRes.json.data.issues.length, 2);

  // Non-official / public callers never get other citizens' linked_reports in detail view
  const citizenDetail = await invokeApp('GET', `/api/issues/${kd1005Id}`, 'tok-c3');
  assert.equal(citizenDetail.status, 200);
  assert.deepEqual(citizenDetail.json.data.linked_reports, []);

  // Government official CAN inspect details & cannot verify KD-1008 before 2 distinct citizens
  const verify1008 = await invokeApp('POST', `/api/issues/${kd1008Id}/verify`, 'tok-gov', { decision: 'verify' });
  assert.equal(verify1008.status, 400);
  assert.match(verify1008.json.message, /2 distinct citizen confirmations/i);

  // KD-1005 (2 distinct citizens) CAN be officially verified
  const verify1005 = await invokeApp('POST', `/api/issues/${kd1005Id}/verify`, 'tok-gov', { decision: 'verify' });
  assert.equal(verify1005.status, 200);
  assert.equal(verify1005.json.data.issue.status, 'verified');
});
