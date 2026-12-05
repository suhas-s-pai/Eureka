import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import {
  isPotholeIssue,
  isIssueVerified,
  evaluateDuplicateAssignment,
} from '../src/services/workflowGuards.js';
import {
  verifyComplaintSchema,
  createRepairRequestSchema,
  submitQuotationSchema,
  inspectionDecisionSchema,
} from '../src/validators/schemas.js';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';

// ============================================================================
// 1. Unit Tests: Workflow Guards & Validation Schemas
// ============================================================================
test('isPotholeIssue identifies roads-potholes and skips other categories', () => {
  assert.equal(isPotholeIssue({ category: { slug: 'roads-potholes', name: 'Roads and potholes' } }), true);
  assert.equal(isPotholeIssue({ category: { slug: 'streetlight-failures', name: 'Streetlight failures' } }), false);
  assert.equal(isPotholeIssue({ category: { slug: 'drainage-blockages', name: 'Drainage blockages' } }), false);
});

test('isIssueVerified checks verification_status and workflow status', () => {
  assert.equal(isIssueVerified({ verification_status: 'unverified', status: 'under_analysis' }), false);
  assert.equal(isIssueVerified({ verification_status: 'official_verified', status: 'verified' }), true);
  assert.equal(isIssueVerified({ verification_status: 'field_verified', status: 'verified' }), true);
  assert.equal(isIssueVerified({ verification_status: 'unverified', status: 'verified' }), true);
});

test('evaluateDuplicateAssignment blocks duplicate active assignments unless authorized', () => {
  assert.deepEqual(evaluateDuplicateAssignment({}), { hasConflicts: false, conflicts: [] });

  assert.throws(
    () =>
      evaluateDuplicateAssignment({
        activeRepairRequests: [{ id: 'rr-1', request_code: 'RR-1001', status: 'pending_team_response' }],
      }),
    (err) => err.statusCode === 409 && err.message.includes('RR-1001')
  );

  assert.throws(
    () =>
      evaluateDuplicateAssignment({
        activeVerificationRequests: [{ id: 'fv-1', request_code: 'INS-1001', status: 'assigned' }],
        allowReassignment: true,
        reassignmentReason: 'ok',
      }),
    (err) => err.statusCode === 400
  );

  const allowed = evaluateDuplicateAssignment({
    activeWorkOrders: [{ id: 'wo-1', work_order_code: 'WO-2001', status: 'assigned' }],
    allowReassignment: true,
    reassignmentReason: 'Original team unavailable due to monsoon emergency',
  });
  assert.equal(allowed.hasConflicts, true);
  assert.equal(allowed.conflicts.length, 1);
});

test('Zod schemas validate verification, repair request, quotation, and inspection decision payloads', () => {
  assert.equal(verifyComplaintSchema.parse({ decision: 'verify' }).decision, 'verify');
  assert.throws(() => createRepairRequestSchema.parse({ master_issue_id: 'bad', team_id: 'bad', scope_notes: 'hi' }));
  assert.equal(
    submitQuotationSchema.parse({
      quoted_amount: 18500,
      estimated_duration_days: 2,
      proposed_method: 'Hot-mix asphalt patching with tack coat',
      materials_breakdown: 'Asphalt 100kg, emulsion 10L',
    }).quoted_amount,
    18500
  );
  assert.equal(
    inspectionDecisionSchema.parse({ decision: 'arrange_government_crew' }).decision,
    'arrange_government_crew'
  );
});

// ============================================================================
// 2. End-to-End Integration Tests (Option 1 & Option 2 + Permissions)
// ============================================================================
function createInMemorySupabaseMock() {
  let seq = 1000;
  const nextId = (prefix) => {
    seq += 1;
    const hex = String(seq).padStart(12, '0');
    return `00000000-0000-4000-8000-${hex}`;
  };

  const db = {
    profiles: [
      { id: '11111111-1111-4111-8111-111111111101', email: 'gov@kudla.gov', full_name: 'Gov Officer', role: 'department_officer', account_status: 'active', contribution_points: 0 },
      { id: '11111111-1111-4111-8111-111111111102', email: 'citizen@kudla.in', full_name: 'Asha Citizen', role: 'citizen', account_status: 'active', contribution_points: 0 },
      { id: '11111111-1111-4111-8111-111111111103', email: 'team1@contractor.in', full_name: 'Ramesh Lead', role: 'contractor', account_status: 'active', contribution_points: 0 },
      { id: '11111111-1111-4111-8111-111111111104', email: 'team2@contractor.in', full_name: 'Other Lead', role: 'contractor', account_status: 'active', contribution_points: 0 },
      {
        id: '11111111-1111-4111-8111-111111111105',
        email: 'eng1@kudla.gov',
        full_name: 'Eng. Kavitha',
        role: 'engineer',
        account_status: 'active',
        department_id: '22222222-2222-4222-8222-222222222201',
        locality: 'Kadri',
        assigned_jurisdiction: 'Kadri',
        availability_status: 'available',
        contribution_points: 0,
      },
      {
        id: '11111111-1111-4111-8111-111111111106',
        email: 'eng2@kudla.gov',
        full_name: 'Eng. Suresh',
        role: 'engineer',
        account_status: 'active',
        department_id: '22222222-2222-4222-8222-222222222201',
        locality: 'Kadri',
        assigned_jurisdiction: 'Kadri',
        availability_status: 'available',
        contribution_points: 0,
      },
    ],
    departments: [{ id: '22222222-2222-4222-8222-222222222201', name: 'Roads & Public Works', code: 'DEPT-ROADS' }],
    issue_categories: [
      { id: '33333333-3333-4333-8333-333333333301', slug: 'roads-potholes', name: 'Roads and potholes' },
    ],
    maintenance_teams: [
      {
        id: '44444444-4444-4444-8444-444444444401',
        name: 'Mangalore Pothole Rapid Contractors',
        leader_id: '11111111-1111-4111-8111-111111111103',
        team_type: 'external',
        approval_status: 'approved',
        is_suspended: false,
        status: 'available',
        capacity_jobs: 4,
        active_jobs_count: 0,
        completed_jobs_count: 10,
      },
      {
        id: '44444444-4444-4444-8444-444444444402',
        name: 'MCC Road Rapid Patch Unit A',
        leader_id: null,
        team_type: 'government',
        approval_status: 'approved',
        is_suspended: false,
        status: 'available',
        capacity_jobs: 3,
        active_jobs_count: 0,
        completed_jobs_count: 14,
      },
    ],
    team_members: [
      { id: 'tm-1', team_id: '44444444-4444-4444-8444-444444444401', user_id: '11111111-1111-4111-8111-111111111103', role_in_team: 'leader' },
    ],
    budgets: [{ id: 'bg-1', department_id: '22222222-2222-4222-8222-222222222201', fiscal_year: '2026-27' }],
    master_issues: [
      {
        id: '55555555-5555-4555-8555-555555555501',
        issue_code: 'KD-9001',
        title: 'Deep pothole near Hampankatta Circle',
        description: 'Large crater causing two-wheeler skids',
        category_id: '33333333-3333-4333-8333-333333333301',
        department_id: '22222222-2222-4222-8222-222222222201',
        latitude: 12.8704,
        longitude: 74.8436,
        locality: 'Hampankatta',
        status: 'under_analysis',
        verification_status: 'unverified',
        priority_level: 'high',
        is_emergency: false,
        risk_score: 78,
        evidence_confidence: 80,
        report_count: 1,
        reopened_count: 0,
        first_reported_at: new Date().toISOString(),
      },
      {
        id: '55555555-5555-4555-8555-555555555502',
        issue_code: 'KD-9002',
        title: 'Sunken carriageway pothole at Kadri',
        description: 'Water-filled pothole near Kadri junction',
        category_id: '33333333-3333-4333-8333-333333333301',
        department_id: '22222222-2222-4222-8222-222222222201',
        latitude: 12.8856,
        longitude: 74.856,
        locality: 'Kadri',
        status: 'under_analysis',
        verification_status: 'unverified',
        priority_level: 'critical',
        is_emergency: false,
        risk_score: 88,
        evidence_confidence: 85,
        report_count: 1,
        reopened_count: 0,
        first_reported_at: new Date().toISOString(),
      },
    ],
    reports: [
      {
        id: '66666666-6666-4666-8666-666666666601',
        report_code: 'RPT-9001',
        reporter_id: '11111111-1111-4111-8111-111111111102',
        category_id: '33333333-3333-4333-8333-333333333301',
        master_issue_id: '55555555-5555-4555-8555-555555555501',
        status: 'under_analysis',
        verification_status: 'pending',
      },
      {
        id: '66666666-6666-4666-8666-666666666602',
        report_code: 'RPT-9002',
        reporter_id: '11111111-1111-4111-8111-111111111102',
        category_id: '33333333-3333-4333-8333-333333333301',
        master_issue_id: '55555555-5555-4555-8555-555555555502',
        status: 'under_analysis',
        verification_status: 'pending',
      },
    ],
    repair_requests: [],
    field_verification_requests: [],
    inspections: [],
    work_orders: [],
    work_order_assignments: [],
    work_progress: [],
    repair_verifications: [],
    reward_configurations: [{ id: 'rc-1', rule_key: 'resolved_roads_potholes', category_slug: 'roads-potholes', points: 50, is_active: true }],
    reward_transactions: [],
    notifications: [],
    audit_logs: [],
    risk_assessments: [],
    scoring_configurations: [{ id: 'sc-1', version: 'DEMO-v1', is_active: true }],
    scoring_criteria: [],
    community_validations: [],
    evidence_analysis: [],
    report_media: [],
    issue_reports: [],
  };

  function enrichRow(table, row) {
    if (!row) return row;
    const copy = { ...row };
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.work_orders = db.work_orders.filter((w) => w.master_issue_id === row.id);
      copy.inspections = db.inspections.filter((i) => i.master_issue_id === row.id);
    }
    if (table === 'repair_requests') {
      copy.team = db.maintenance_teams.find((t) => t.id === row.team_id) || null;
      copy.master_issue = db.master_issues.find((m) => m.id === row.master_issue_id) || null;
    }
    if (table === 'inspections') {
      copy.master_issue = db.master_issues.find((m) => m.id === row.master_issue_id) || null;
    }
    if (table === 'work_orders') {
      copy.progress = db.work_progress.filter((p) => p.work_order_id === row.id);
      copy.assignments = db.work_order_assignments.filter((a) => a.work_order_id === row.id);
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
          if (f.type === 'ilike') return String(r[f.col] || '').toLowerCase() === String(f.val || '').toLowerCase();
          if (f.type === 'in') return f.vals.includes(r[f.col]);
          return true;
        });

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const row = { id: item.id || nextId(table), created_at: new Date().toISOString(), ...item };
          if (table === 'repair_requests' && !row.request_code) row.request_code = `RR-${seq}`;
          if (table === 'field_verification_requests' && !row.request_code) row.request_code = `INS-${seq}`;
          if (table === 'work_orders' && !row.work_order_code) row.work_order_code = `WO-${seq}`;
          db[table].push(row);
          return enrichRow(table, row);
        });
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: inserted[0] || null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (state.op === 'update') {
        const updated = [];
        for (let idx = 0; idx < rows.length; idx += 1) {
          if (matches(rows[idx])) {
            rows[idx] = { ...rows[idx], ...state.payload, updated_at: new Date().toISOString() };
            updated.push(enrichRow(table, rows[idx]));
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: updated[0] || null, error: null };
        }
        return { data: updated, error: null };
      }

      const found = rows.filter(matches).map((r) => enrichRow(table, r));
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
      update(payload) { state.op = 'update'; state.payload = payload; return builder; },
      eq(col, val) { state.filters.push({ type: 'eq', col, val }); return builder; },
      ilike(col, val) { state.filters.push({ type: 'ilike', col, val }); return builder; },
      in(col, vals) { state.filters.push({ type: 'in', col, vals }); return builder; },
      order() { return builder; },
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
    auth: {
      getUser: async (token) => {
        const userMap = {
          'token-gov': { id: '11111111-1111-4111-8111-111111111101', email: 'gov@kudla.gov' },
          'token-citizen': { id: '11111111-1111-4111-8111-111111111102', email: 'citizen@kudla.in' },
          'token-team1': { id: '11111111-1111-4111-8111-111111111103', email: 'team1@contractor.in' },
          'token-team2': { id: '11111111-1111-4111-8111-111111111104', email: 'team2@contractor.in' },
          'token-eng1': { id: '11111111-1111-4111-8111-111111111105', email: 'eng1@kudla.gov' },
          'token-eng2': { id: '11111111-1111-4111-8111-111111111106', email: 'eng2@kudla.gov' },
        };
        const u = userMap[token];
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
    const fakeSocket = new Duplex({
      read() {},
      write(_chunk, _enc, cb) {
        cb();
      },
    });
    fakeSocket.remoteAddress = '127.0.0.1';
    fakeSocket.setTimeout = () => {};
    fakeSocket.setNoDelay = () => {};
    fakeSocket.setKeepAlive = () => {};
    req.socket = fakeSocket;
    req.connection = fakeSocket;

    const chunks = [];
    const resHeaders = {};
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.headersSent = false;
    res.setHeader = (k, v) => {
      resHeaders[k.toLowerCase()] = v;
    };
    res.getHeader = (k) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k) => {
      delete resHeaders[k.toLowerCase()];
    };
    res.writeHead = (code, hdrs = {}) => {
      res.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
      res.headersSent = true;
      return res;
    };
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      res.headersSent = true;
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve({ status: res.statusCode, json: text ? JSON.parse(text) : {} });
      } catch (err) {
        reject(new Error(`Non-JSON response (${res.statusCode}): ${text}`));
      }
      res.emit('finish');
    };

    app(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

test('End-to-End Option 1 (Hire Repair Team) and Option 2 (Field Engineer) with permissions & audit trail', async (t) => {
  if (!supabaseAdmin) {
    t.skip('supabaseAdmin is null when env vars are missing');
    return;
  }

  const mock = createInMemorySupabaseMock();
  const origFrom = supabaseAdmin.from.bind(supabaseAdmin);
  const origGetUser = supabaseAdmin.auth.getUser.bind(supabaseAdmin.auth);

  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth.getUser = mock.auth.getUser;

  t.after(() => {
    supabaseAdmin.from = origFrom;
    supabaseAdmin.auth.getUser = origGetUser;
  });

  const server = null;
  const request = (_srv, method, path, token, body) => invokeApp(method, path, token, body);

  const issue1Id = '55555555-5555-4555-8555-555555555501';
  const issue2Id = '55555555-5555-4555-8555-555555555502';
  const extTeamId = '44444444-4444-4444-8444-444444444401';
  const govTeamId = '44444444-4444-4444-8444-444444444402';
  const eng1Id = '11111111-1111-4111-8111-111111111105';
  const eng2Id = '11111111-1111-4111-8111-111111111106';

  // ---------------- PATH 1: HIRE A REPAIR TEAM ----------------
  // Permission check: citizen cannot verify complaint
  const unauthVerify = await request(server, 'POST', `/api/issues/${issue1Id}/verify`, 'token-citizen', {
    decision: 'verify',
  });
  assert.equal(unauthVerify.status, 403);

  // Cannot send repair request before verification
  const preVerifyReq = await request(server, 'POST', '/api/repair-requests', 'token-gov', {
    master_issue_id: issue1Id,
    team_id: extTeamId,
    scope_notes: 'Patch pothole immediately',
  });
  assert.equal(preVerifyReq.status, 400);

  // Gov Official verifies complaint
  const verifyRes = await request(server, 'POST', `/api/issues/${issue1Id}/verify`, 'token-gov', {
    decision: 'verify',
    notes: 'Verified citizen photos and GPS near Hampankatta Circle',
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(verifyRes.json.data.issue.status, 'verified');
  assert.equal(mock.db.reports[0].status, 'verified');

  // Gov Official sends repair request to approved external repair team
  const rrRes = await request(server, 'POST', '/api/repair-requests', 'token-gov', {
    master_issue_id: issue1Id,
    team_id: extTeamId,
    scope_notes: 'Mill damaged asphalt and apply hot-mix bituminous patch',
    quotation_required: true,
  });
  assert.equal(rrRes.status, 201);
  const rrId = rrRes.json.data.repair_request.id;
  assert.equal(mock.db.master_issues[0].execution_path, 'hire_repair_team');
  assert.equal(mock.db.master_issues[0].status, 'repair_requested');

  // Duplicate active assignment prevented
  const dupRes = await request(server, 'POST', '/api/repair-requests', 'token-gov', {
    master_issue_id: issue1Id,
    team_id: extTeamId,
    scope_notes: 'Duplicate attempt',
  });
  assert.equal(dupRes.status, 409);

  // Another contractor not in team1 is forbidden from accepting
  const wrongTeamRes = await request(server, 'POST', `/api/repair-requests/${rrId}/respond`, 'token-team2', {
    decision: 'accept',
  });
  assert.equal(wrongTeamRes.status, 403);

  // Assigned team accepts request
  const acceptRes = await request(server, 'POST', `/api/repair-requests/${rrId}/respond`, 'token-team1', {
    decision: 'accept',
    note: 'Crew ready to mobilize within 24 hours',
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.json.data.repair_request.status, 'accepted');

  // Team submits quotation
  const quoteRes = await request(server, 'POST', `/api/repair-requests/${rrId}/quotation`, 'token-team1', {
    quoted_amount: 24500,
    estimated_duration_days: 2,
    proposed_method: 'Saw-cut perimeter, tack coat, hot-mix asphalt compaction',
    materials_breakdown: 'Bituminous concrete 180kg, tack coat 15L',
  });
  assert.equal(quoteRes.status, 200);
  assert.equal(quoteRes.json.data.repair_request.status, 'quotation_submitted');

  // Gov Official approves quotation -> creates Work Order
  const approveQuoteRes = await request(server, 'POST', `/api/repair-requests/${rrId}/review-quotation`, 'token-gov', {
    decision: 'approve',
    review_notes: 'Quotation within municipal rate schedule',
  });
  assert.equal(approveQuoteRes.status, 201);
  const wo1Id = approveQuoteRes.json.data.work_order.id;
  assert.equal(mock.db.master_issues[0].status, 'assigned');

  // Team starts work, updates progress, submits completion
  const startWoRes = await request(server, 'POST', `/api/work-orders/${wo1Id}/start`, 'token-team1');
  assert.equal(startWoRes.status, 200);
  assert.equal(mock.db.master_issues[0].status, 'in_progress');

  const progRes = await request(server, 'POST', `/api/work-orders/${wo1Id}/progress`, 'token-team1', {
    progress_percent: 60,
    status_note: 'Damaged cavity excavated and sub-base compacted',
  });
  assert.equal(progRes.status, 200);

  const compRes = await request(server, 'POST', `/api/work-orders/${wo1Id}/submit-completion`, 'token-team1', {
    completion_description: 'Hot-mix resurfacing completed and compacted flush with road.',
  });
  assert.equal(compRes.status, 200);
  assert.equal(mock.db.master_issues[0].status, 'awaiting_repair_verification');

  // Contractor cannot approve own completion
  const selfVerify = await request(server, 'POST', `/api/work-orders/${wo1Id}/verify`, 'token-team1', {
    verification_status: 'approved_resolved',
    observations: 'Self-approve attempt',
  });
  assert.equal(selfVerify.status, 403);

  // Gov Official verifies completion -> Issue & citizen report marked resolved + points awarded
  const govVerifyWo = await request(server, 'POST', `/api/work-orders/${wo1Id}/verify`, 'token-gov', {
    verification_status: 'approved_resolved',
    observations: 'Verified repaired carriageway surface and clean finish.',
  });
  assert.equal(govVerifyWo.status, 200);
  assert.equal(mock.db.master_issues[0].status, 'resolved');
  assert.equal(mock.db.reports[0].status, 'resolved');

  // ---------------- PATH 2: CHOOSE A FIELD ENGINEER ----------------
  const verify2Res = await request(server, 'POST', `/api/issues/${issue2Id}/verify`, 'token-gov', {
    decision: 'verify',
    notes: 'Verified Kadri sunken pothole complaint',
  });
  assert.equal(verify2Res.status, 200);

  // Gov assigns Field Engineer 1
  const assignEngRes = await request(server, 'POST', '/api/inspections/requests', 'token-gov', {
    master_issue_id: issue2Id,
    engineer_id: eng1Id,
    reason: 'Assess base failure and water seepage under pothole',
    instructions: 'Record dimensions and recommend structural repair method',
    execution_path: 'field_engineer',
  });
  assert.equal(assignEngRes.status, 201);
  const fvrId = assignEngRes.json.data.request.id;
  assert.equal(mock.db.master_issues[1].execution_path, 'field_engineer');
  assert.equal(mock.db.master_issues[1].status, 'inspection_assigned');

  // Duplicate active assignment prevented
  const dupEngRes = await request(server, 'POST', '/api/inspections/requests', 'token-gov', {
    master_issue_id: issue2Id,
    engineer_id: eng2Id,
    reason: 'Second engineer attempt',
  });
  assert.equal(dupEngRes.status, 409);

  // Engineer 2 cannot start Engineer 1's task
  const wrongEngStart = await request(server, 'POST', `/api/inspections/requests/${fvrId}/start`, 'token-eng2');
  assert.equal(wrongEngStart.status, 403);

  // Engineer 1 starts & submits technical inspection report
  const engStart = await request(server, 'POST', `/api/inspections/requests/${fvrId}/start`, 'token-eng1');
  assert.equal(engStart.status, 200);

  const inspSubmit = await request(server, 'POST', '/api/inspections', 'token-eng1', {
    master_issue_id: issue2Id,
    verification_request_id: fvrId,
    inspection_type: 'field',
    physical_observations: 'Sub-base water saturation detected with 14cm crater depth along bus lane.',
    damage_measurements: { length_cm: 140, width_cm: 95, depth_cm: 14, affected_area_sqm: 1.33, severity_grade: 'critical' },
    safety_concerns: 'High risk of axle damage and cyclist falls during rain',
    recommended_method: 'Excavate wet sub-base, lay WMM aggregate, seal with hot-mix bitumen',
    estimated_repair_cost: 32000,
    estimated_duration_hours: 12,
    inspection_outcome: 'issue_confirmed',
    actual_latitude: 12.8856,
    actual_longitude: 74.856,
  });
  assert.equal(inspSubmit.status, 201);
  const inspId = inspSubmit.json.data.inspection.id;
  assert.equal(mock.db.master_issues[1].status, 'inspection_submitted');

  // Engineer cannot authorize own repair decision
  const engDecisionAttempt = await request(server, 'POST', `/api/inspections/${inspId}/decision`, 'token-eng1', {
    decision: 'arrange_government_crew',
  });
  assert.equal(engDecisionAttempt.status, 403);

  // Gov Official requests re-inspection first, then authorizes Government Repair Crew on new report
  const reinsRes = await request(server, 'POST', `/api/inspections/${inspId}/decision`, 'token-gov', {
    decision: 'request_reinspection',
    notes: 'Please check adjacent storm drain inlet connectivity before final repair',
  });
  assert.equal(reinsRes.status, 200);
  assert.equal(mock.db.master_issues[1].status, 'inspection_assigned');

  const insp2Submit = await request(server, 'POST', '/api/inspections', 'token-eng1', {
    master_issue_id: issue2Id,
    verification_request_id: fvrId,
    inspection_type: 'field',
    physical_observations: 'Storm drain inlet is clear; localized base failure only.',
    damage_measurements: { length_cm: 140, width_cm: 95, depth_cm: 14, severity_grade: 'critical' },
    safety_concerns: 'Needs night reflective barricades until repaired',
    recommended_method: 'WMM compaction + hot-mix bituminous restoration',
    estimated_repair_cost: 30000,
    inspection_outcome: 'issue_confirmed',
  });
  assert.equal(insp2Submit.status, 201);
  const insp2Id = insp2Submit.json.data.inspection.id;

  const govCrewRes = await request(server, 'POST', `/api/inspections/${insp2Id}/decision`, 'token-gov', {
    decision: 'arrange_government_crew',
    team_id: govTeamId,
    estimated_cost: 30000,
    notes: 'Deploy MCC Road Rapid Patch Unit A per engineer technical specs',
  });
  assert.equal(govCrewRes.status, 201);
  assert.equal(govCrewRes.json.data.work_order.assignment_mode, 'government_crew');
  assert.equal(mock.db.master_issues[1].execution_path, 'government_crew');
  assert.equal(mock.db.master_issues[1].status, 'assigned');

  // Also verify Option 2 -> hire_external_team decision path on a new inspection
  const fvr3Res = await request(server, 'POST', '/api/inspections/requests', 'token-gov', {
    master_issue_id: issue2Id,
    engineer_id: eng2Id,
    reason: 'Post-repair follow-up or external procurement check',
    allow_reassignment: true,
    reassignment_reason: 'Evaluating external contractor option',
  });
  assert.equal(fvr3Res.status, 201);
  const fvr3Id = fvr3Res.json.data.request.id;

  const insp3Submit = await request(server, 'POST', '/api/inspections', 'token-eng2', {
    master_issue_id: issue2Id,
    verification_request_id: fvr3Id,
    inspection_type: 'field',
    physical_observations: 'Requires specialized milling machine from external contractor.',
    recommended_method: 'Cold milling and hot-mix overlay',
    inspection_outcome: 'issue_confirmed',
  });
  assert.equal(insp3Submit.status, 201);

  const hireExtDecision = await request(
    server,
    'POST',
    `/api/inspections/${insp3Submit.json.data.inspection.id}/decision`,
    'token-gov',
    {
      decision: 'hire_external_team',
      notes: 'Proceeding with approved external repair team procurement',
    }
  );
  assert.equal(hireExtDecision.status, 200);
  assert.equal(mock.db.master_issues[1].execution_path, 'hire_repair_team');
  assert.equal(mock.db.master_issues[1].status, 'verified');

  // Verify audit trail captured decisions for both issues
  const issue1Audits = mock.db.audit_logs.filter((a) => a.related_issue_id === issue1Id).map((a) => a.action);
  assert.ok(issue1Audits.includes('COMPLAINT_VERIFIED'));
  assert.ok(issue1Audits.includes('REPAIR_REQUEST_SENT'));
  assert.ok(issue1Audits.includes('REPAIR_REQUEST_ACCEPTED'));
  assert.ok(issue1Audits.includes('REPAIR_QUOTATION_SUBMITTED'));
  assert.ok(issue1Audits.includes('REPAIR_QUOTATION_APPROVED_WORK_ORDER_CREATED'));
  assert.ok(issue1Audits.includes('REPAIR_VERIFIED_RESOLVED'));

  const issue2Audits = mock.db.audit_logs.filter((a) => a.related_issue_id === issue2Id).map((a) => a.action);
  assert.ok(issue2Audits.includes('COMPLAINT_VERIFIED'));
  assert.ok(issue2Audits.includes('FIELD_VERIFICATION_REQUESTED'));
  assert.ok(issue2Audits.includes('INSPECTION_REPORT_SUBMITTED'));
  assert.ok(issue2Audits.includes('INSPECTION_REINSPECTION_REQUESTED'));
  assert.ok(issue2Audits.includes('INSPECTION_DECISION_GOVERNMENT_CREW_WORK_ORDER'));
});
