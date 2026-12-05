import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';

function createGovAdminMock(options = {}) {
  let seq = 2000;
  const nextId = () => {
    seq += 1;
    return `00000000-0000-4000-9000-${String(seq).padStart(12, '0')}`;
  };

  const db = {
    profiles: [
      {
        id: '11111111-1111-4111-8111-111111111101',
        email: 'gov@kudla.gov',
        full_name: 'Gov Commissioner',
        role: 'government_admin',
        account_status: 'active',
        assigned_jurisdiction: 'Mangaluru City Corporation',
      },
      {
        id: '11111111-1111-4111-8111-111111111105',
        email: 'eng1@kudla.gov',
        full_name: 'Eng. Kavitha Rao',
        phone: '9845001122',
        role: 'engineer',
        account_status: 'active',
        department_id: '22222222-2222-4222-8222-222222222201',
        assigned_jurisdiction: 'Hampankatta Ward',
        availability_status: 'available',
        created_at: '2026-03-01T10:00:00Z',
      },
      {
        id: '11111111-1111-4111-8111-111111111106',
        email: 'eng2@kudla.gov',
        full_name: 'Eng. Suresh Hegde',
        phone: '9845003344',
        role: 'engineer',
        account_status: 'active',
        department_id: '22222222-2222-4222-8222-222222222201',
        assigned_jurisdiction: 'Kadri Ward',
        availability_status: 'unavailable',
        created_at: '2026-03-02T10:00:00Z',
      },
      {
        id: '11111111-1111-4111-8111-111111111103',
        email: 'teamlead@contractor.in',
        full_name: 'Prakash Shetty',
        role: 'citizen',
        account_status: 'active',
        created_at: '2026-03-01T10:00:00Z',
      },
    ],
    departments: [
      { id: '22222222-2222-4222-8222-222222222201', name: 'Roads & Public Works', code: 'DEPT-ROADS' },
    ],
    issue_categories: [
      { id: '33333333-3333-4333-8333-333333333301', slug: 'roads-potholes', name: 'Roads and potholes' },
    ],
    maintenance_teams: [
      {
        id: '44444444-4444-4444-8444-444444444401',
        name: 'Kudla Approved Patch Unit',
        leader_id: '11111111-1111-4111-8111-111111111103',
        team_type: 'external',
        approval_status: 'approved',
        is_suspended: false,
        status: 'available',
        capacity_jobs: 4,
        active_jobs_count: 0,
        completed_jobs_count: 6,
      },
      {
        id: '44444444-4444-4444-8444-444444444409',
        name: 'Pending Unapproved Contractors',
        leader_id: null,
        team_type: 'external',
        approval_status: 'pending',
        is_suspended: false,
        status: 'available',
        capacity_jobs: 3,
        active_jobs_count: 0,
        completed_jobs_count: 0,
      },
    ],
    team_members: [],
    master_issues: [
      {
        id: '55555555-5555-4555-8555-555555555501',
        issue_code: 'KD-1005',
        title: 'Main road crater near Hampankatta signal',
        description: 'Deep pothole near bus bay causing traffic bottlenecks.',
        category_id: '33333333-3333-4333-8333-333333333301',
        department_id: '22222222-2222-4222-8222-222222222201',
        locality: 'Hampankatta',
        status: 'verified',
        verification_status: 'official_verified',
        priority_level: 'high',
        is_emergency: false,
        risk_score: 76,
        evidence_confidence: 74,
        report_count: 3,
        reopened_count: 0,
        first_reported_at: '2026-03-04T09:00:00Z',
        updated_at: '2026-03-04T10:00:00Z',
      },
    ],
    reports: [
      {
        id: '66666666-6666-4666-8666-666666666601',
        report_code: 'RPT-1005A',
        reporter_id: 'aaaa1111-1111-4111-8111-111111111101',
        master_issue_id: '55555555-5555-4555-8555-555555555501',
        status: 'verified',
        verification_status: 'verified',
      },
      {
        id: '66666666-6666-4666-8666-666666666602',
        report_code: 'RPT-1005B',
        reporter_id: 'aaaa1111-1111-4111-8111-111111111102',
        master_issue_id: '55555555-5555-4555-8555-555555555501',
        status: 'verified',
        verification_status: 'verified',
      },
    ],
    risk_assessments: [
      {
        id: 'ra-1',
        master_issue_id: '55555555-5555-4555-8555-555555555501',
        risk_score: 76,
        confidence_score: 74,
        priority_level: 'high',
        calculation_breakdown: { category_profile: 'roads-potholes', unknown_factors: ['crater depth (not measured)'] },
        explanation_reasons: ['Repeated citizen reports at intersection'],
        assessed_at: '2026-03-04T10:00:00Z',
      },
    ],
    field_engineer_applications: [
      {
        id: '77777777-7777-4777-8777-777777777701',
        application_code: 'FEA-1001',
        user_id: '11111111-1111-4111-8111-111111111105',
        full_name: 'Eng. Kavitha Rao',
        email: 'eng1@kudla.gov',
        service_area: 'Hampankatta Ward',
        status: 'APPROVED',
        created_at: '2026-02-28T10:00:00Z',
      },
      {
        id: '77777777-7777-4777-8777-777777777702',
        application_code: 'FEA-1002',
        user_id: '11111111-1111-4111-8111-111111111103',
        full_name: 'Prakash Shetty',
        email: 'teamlead@contractor.in',
        service_area: 'Kadri Ward',
        status: 'PENDING',
        created_at: '2026-03-03T10:00:00Z',
      },
    ],
    field_verification_requests: [],
    inspections: [
      {
        id: '88888888-8888-4888-8888-888888888801',
        master_issue_id: '55555555-5555-4555-8555-555555555501',
        inspector_id: '11111111-1111-4111-8111-111111111105',
        physical_observations: 'Edge collapse measures roughly 1.2m wide along bus bay.',
        recommended_method: 'Hot-mix resurfacing needed',
        status: 'submitted',
        submitted_at: '2026-03-04T12:00:00Z',
        created_at: '2026-03-04T12:00:00Z',
      },
    ],
    work_orders: [],
    work_order_assignments: [],
    work_progress: [],
    repair_verifications: [],
    repair_requests: [],
    budgets: [],
    notifications: [],
    audit_logs: [],
    scoring_configurations: [],
  };

  function enrichRow(table, row) {
    if (!row) return row;
    const copy = { ...row };
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.work_orders = db.work_orders.filter((w) => w.master_issue_id === row.id);
    }
    if (table === 'inspections') {
      copy.master_issue = db.master_issues.find((m) => m.id === row.master_issue_id) || null;
      copy.inspector = db.profiles.find((p) => p.id === row.inspector_id) || null;
    }
    if (table === 'work_orders') {
      copy.progress = db.work_progress.filter((p) => p.work_order_id === row.id);
      copy.assignments = db.work_order_assignments.filter((a) => a.work_order_id === row.id);
      copy.master_issue = db.master_issues.find((m) => m.id === row.master_issue_id) || null;
    }
    if (table === 'field_verification_requests') {
      copy.master_issue = db.master_issues.find((m) => m.id === row.master_issue_id) || null;
      copy.engineer = db.profiles.find((p) => p.id === row.engineer_id) || null;
    }
    return copy;
  }

  function makeBuilder(table) {
    const state = { filters: [], op: 'select', payload: null, selectStr: '*', singleMode: null };

    const exec = async () => {
      if (options.missingTables?.includes(table)) {
        return { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` } };
      }
      if (options.missingProfileColumns && table === 'profiles' && state.selectStr.includes('availability_status')) {
        return { data: null, error: { code: '42703', message: 'column profiles.availability_status does not exist' } };
      }
      if (
        options.missingProfileColumns &&
        table === 'profiles' &&
        state.op === 'update' &&
        (state.payload.block_reason !== undefined || state.payload.availability_status !== undefined)
      ) {
        return { data: null, error: { code: '42703', message: 'column profiles.block_reason does not exist' } };
      }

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
          const row = { id: item.id || nextId(), created_at: new Date().toISOString(), ...item };
          if (table === 'work_orders' && !row.work_order_code) row.work_order_code = `WO-${seq}`;
          if (table === 'field_verification_requests' && !row.request_code) row.request_code = `INS-${seq}`;
          db[table].push(row);
          return enrichRow(table, row);
        });
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') return { data: inserted[0] || null, error: null };
        return { data: inserted, error: null };
      }

      if (state.op === 'update') {
        const updated = [];
        for (let i = 0; i < rows.length; i += 1) {
          if (matches(rows[i])) {
            rows[i] = { ...rows[i], ...state.payload, updated_at: new Date().toISOString() };
            updated.push(enrichRow(table, rows[i]));
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') return { data: updated[0] || null, error: null };
        return { data: updated, error: null };
      }

      const found = rows.filter(matches).map((r) => enrichRow(table, r));
      if (state.singleMode === 'single') {
        return found[0] ? { data: found[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'Not found' } };
      }
      if (state.singleMode === 'maybeSingle') return { data: found[0] || null, error: null };
      return { data: found, error: null, count: found.length };
    };

    const builder = {
      select(str = '*') { state.selectStr = str; return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
      update(payload) { state.op = 'update'; state.payload = payload; return builder; },
      eq(col, val) { state.filters.push({ type: 'eq', col, val }); return builder; },
      ilike(col, val) { state.filters.push({ type: 'ilike', col, val }); return builder; },
      in(col, vals) { state.filters.push({ type: 'in', col, vals }); return builder; },
      not() { return builder; },
      order() { return builder; },
      limit() { return builder; },
      range() { return builder; },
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
        if (token === 'token-gov') {
          return { data: { user: { id: '11111111-1111-4111-8111-111111111101', email: 'gov@kudla.gov' } }, error: null };
        }
        if (token === 'token-eng1') {
          return { data: { user: { id: '11111111-1111-4111-8111-111111111105', email: 'eng1@kudla.gov' } }, error: null };
        }
        return { data: { user: null }, error: { message: 'Invalid token' } };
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
      let parsed = text;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        // non-JSON body
      }
      resolve({ status: res.statusCode, headers: resHeaders, body: parsed });
      res.emit('finish');
    };

    app.handle(req, res, reject);
  });
}

function installMock(mock) {
  const originals = { from: supabaseAdmin.from, auth: supabaseAdmin.auth };
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth = mock.auth;
  return () => {
    supabaseAdmin.from = originals.from;
    supabaseAdmin.auth = originals.auth;
  };
}

test('Module 1 (Intelligence): queue, history, and emergency escalation/clear endpoints work end-to-end', async () => {
  const mock = createGovAdminMock();
  const restore = installMock(mock);
  try {
    const qRes = await invokeApp('GET', '/api/intelligence/queue', 'token-gov');
    assert.equal(qRes.status, 200);
    assert.equal(qRes.body.data.queue.length, 1);
    assert.equal(qRes.body.data.queue[0].distinct_citizen_confirmations, 2);

    const escRes = await invokeApp(
      'POST',
      '/api/intelligence/escalate/55555555-5555-4555-8555-555555555501',
      'token-gov',
      { action: 'escalate', reason: 'School zone morning traffic risk verified by ward officer' }
    );
    assert.equal(escRes.status, 200);
    assert.equal(escRes.body.data.issue.is_emergency, true);
    assert.equal(escRes.body.data.issue.priority_level, 'emergency');
    assert.ok(mock.db.audit_logs.some((l) => l.action === 'EMERGENCY_ESCALATED'));

    const histRes = await invokeApp('GET', '/api/intelligence/history/55555555-5555-4555-8555-555555555501', 'token-gov');
    assert.equal(histRes.status, 200);
    assert.ok(histRes.body.data.assessments.length >= 1);
    assert.ok(histRes.body.data.escalation_history.length >= 1);

    const clrRes = await invokeApp(
      'POST',
      '/api/intelligence/escalate/55555555-5555-4555-8555-555555555501',
      'token-gov',
      { action: 'clear', reason: 'Barricades installed and risk downgraded after site check' }
    );
    assert.equal(clrRes.status, 200);
    assert.equal(clrRes.body.data.issue.is_emergency, false);
  } finally {
    restore();
  }
});

test('Module 2 (Field Engineers): resilient against missing profile columns and unmigrated verification requests', async () => {
  const mock = createGovAdminMock({
    missingProfileColumns: true,
    missingTables: ['field_verification_requests'],
  });
  const restore = installMock(mock);
  try {
    const listRes = await invokeApp('GET', '/api/admin/engineers', 'token-gov');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.engineers.length, 2);
    assert.equal(listRes.body.data.engineers[0].availability_status, 'available');

    const reqRes = await invokeApp('GET', '/api/inspections/requests', 'token-gov');
    assert.equal(reqRes.status, 200);
    assert.equal(reqRes.body.data.schema_ready, false);
    assert.deepEqual(reqRes.body.data.requests, []);
  } finally {
    restore();
  }
});

test('Module 2 (Field Engineers): availability enforcement, provisioning duplicate guard, blocking, and inspection review', async () => {
  const mock = createGovAdminMock();
  const restore = installMock(mock);
  try {
    // Unavailable engineer cannot be assigned verification request (400)
    const blockedAssign = await invokeApp('POST', '/api/inspections/requests', 'token-gov', {
      master_issue_id: '55555555-5555-4555-8555-555555555501',
      engineer_id: '11111111-1111-4111-8111-111111111106',
      reason: 'Inspect bus bay sinkhole depth',
      instructions: 'Measure depth and pavement cracking',
    });
    assert.equal(blockedAssign.status, 400);

    // Duplicate engineer provisioning from already-active approved application fails with 409
    const dupEng = await invokeApp('POST', '/api/admin/engineers/provision', 'token-gov', {
      application_id: '77777777-7777-4777-8777-777777777701',
    });
    assert.equal(dupEng.status, 409);

    // Block and unblock engineer while preserving inspection history
    const blockRes = await invokeApp('PATCH', '/api/admin/engineers/11111111-1111-4111-8111-111111111105/block', 'token-gov', {
      block: true,
      reason: 'Pending inquiry on delayed ward reports',
    });
    assert.equal(blockRes.status, 200);
    assert.equal(blockRes.body.data.engineer.account_status, 'suspended');

    const unblockRes = await invokeApp('PATCH', '/api/admin/engineers/11111111-1111-4111-8111-111111111105/block', 'token-gov', {
      block: false,
      reason: 'Inquiry cleared by commissioner',
    });
    assert.equal(unblockRes.status, 200);
    assert.equal(unblockRes.body.data.engineer.account_status, 'active');

    // Inspection review supports needs_info (never auto-resolving issue)
    const needsInfoRes = await invokeApp('PATCH', '/api/inspections/88888888-8888-4888-8888-888888888801/review', 'token-gov', {
      action: 'needs_info',
      rejection_reason: 'Please attach depth tape measurement photo',
    });
    assert.equal(needsInfoRes.status, 200);
    assert.equal(needsInfoRes.body.data.inspection.government_review_status, 'needs_info');
    assert.notEqual(mock.db.master_issues[0].status, 'resolved');
  } finally {
    restore();
  }
});

test('Module 3 (Work Orders): enforces approved teams and legal lifecycle status transitions', async () => {
  const mock = createGovAdminMock();
  const restore = installMock(mock);
  try {
    // Reject assigning pending/unapproved team
    const unapprovedRes = await invokeApp('POST', '/api/work-orders', 'token-gov', {
      master_issue_id: '55555555-5555-4555-8555-555555555501',
      department_id: '22222222-2222-4222-8222-222222222201',
      team_id: '44444444-4444-4444-8444-444444444409',
      title: 'Hampankatta Bus Bay Asphalt Resurfacing',
      work_description: 'Excavate damaged sub-base, apply tack coat, and compact hot-mix asphalt.',
      estimated_cost: 25000,
    });
    assert.equal(unapprovedRes.status, 400);

    // Create draft work order without team
    const draftRes = await invokeApp('POST', '/api/work-orders', 'token-gov', {
      master_issue_id: '55555555-5555-4555-8555-555555555501',
      department_id: '22222222-2222-4222-8222-222222222201',
      title: 'Hampankatta Bus Bay Asphalt Resurfacing',
      work_description: 'Excavate damaged sub-base, apply tack coat, and compact hot-mix asphalt.',
      estimated_cost: 25000,
      draft: true,
    });
    assert.equal(draftRes.status, 201);
    const woId = draftRes.body.data.work_order.id;

    // Illegal jump straight to resolved is blocked
    const illegalRes = await invokeApp('PATCH', `/api/work-orders/${woId}/status`, 'token-gov', {
      status: 'resolved',
    });
    assert.equal(illegalRes.status, 400);

    // Legal transition awaiting_approval -> work_order_created, then assign approved team
    const legalRes = await invokeApp('PATCH', `/api/work-orders/${woId}/status`, 'token-gov', {
      status: 'work_order_created',
      reason: 'Approved by commissioner for execution',
    });
    assert.equal(legalRes.status, 200);
    assert.equal(legalRes.body.data.work_order.status, 'work_order_created');

    const assignRes = await invokeApp('POST', `/api/work-orders/${woId}/assign`, 'token-gov', {
      team_id: '44444444-4444-4444-8444-444444444401',
      notes: 'Assign vetted patch unit',
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.data.assignment.team_id, '44444444-4444-4444-8444-444444444401');
    assert.equal(mock.db.work_orders.find((w) => w.id === woId).status, 'assigned');
  } finally {
    restore();
  }
});

test('Module 4 (Role Approval): handles missing repair_team_applications schema and full engineer review actions', async () => {
  const mock = createGovAdminMock({ missingTables: ['repair_team_applications'] });
  const restore = installMock(mock);
  try {
    const rtRes = await invokeApp('GET', '/api/repair-teams/applications', 'token-gov');
    assert.equal(rtRes.status, 200);
    assert.equal(rtRes.body.data.schema_ready, false);
    assert.deepEqual(rtRes.body.data.applications, []);

    // Request info on pending field engineer application FEA-1002
    const infoRes = await invokeApp(
      'PATCH',
      '/api/field-engineer-applications/77777777-7777-4777-8777-777777777702/review',
      'token-gov',
      { action: 'request_info', feedback: 'Upload engineering registration certificate' }
    );
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.body.data.application.status, 'UNDER_REVIEW');

    // Re-approving already approved FEA-1001 is blocked with 409
    const dupApprove = await invokeApp(
      'PATCH',
      '/api/field-engineer-applications/77777777-7777-4777-8777-777777777701/review',
      'token-gov',
      { action: 'approve', feedback: 'Duplicate click' }
    );
    assert.equal(dupApprove.status, 409);

    // Suspend previously approved FEA-1001
    const suspendRes = await invokeApp(
      'PATCH',
      '/api/field-engineer-applications/77777777-7777-4777-8777-777777777701/review',
      'token-gov',
      { action: 'suspend', rejection_reason: 'Credentials placed under audit' }
    );
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.body.data.application.status, 'SUSPENDED');
  } finally {
    restore();
  }
});
