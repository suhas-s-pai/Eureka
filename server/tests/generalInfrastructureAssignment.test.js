import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';

function createGeneralInfraMock() {
  let seq = 9000;
  const nextUuid = () => {
    seq += 1;
    return `00000000-0000-4000-9200-${String(seq).padStart(12, '0')}`;
  };

  const DEPT_ROADS = '11111111-1111-1111-1111-111111111101';
  const DEPT_OTHER = '11111111-1111-1111-1111-111111111107';
  const DEPT_GEN_INFRA = '11111111-1111-1111-1111-111111111112';
  const DEPT_INACTIVE = '11111111-1111-1111-1111-111111111199';

  const db = {
    departments: [
      { id: DEPT_ROADS, name: 'Roads & Public Works', code: 'DEPT-ROADS', is_active: true },
      { id: DEPT_OTHER, name: 'Inter-Agency & Other Authorities', code: 'DEPT-OTHER', is_active: true },
      { id: DEPT_GEN_INFRA, name: 'General Infrastructure', code: 'DEPT-GEN-INFRA', is_active: true },
      { id: DEPT_INACTIVE, name: 'Deprecated Department', code: 'DEPT-OLD', is_active: false },
    ],
    jurisdictions: [
      {
        id: '22222222-2222-2222-2222-222222222203',
        name: 'Bejai & Lalbagh',
        code: 'WARD-31',
        authority_name: 'Mangalore City Corporation',
        locality_names: ['Bejai', 'Lalbagh', 'Kapikad'],
      },
      {
        id: '22222222-2222-2222-2222-222222222205',
        name: 'Surathkal & NITK Corridor',
        code: 'WARD-02',
        authority_name: 'Mangalore City Corporation',
        locality_names: ['Surathkal'],
      },
    ],
    issue_categories: [
      {
        id: '33333333-3333-3333-3333-333333333313',
        slug: 'other-infrastructure',
        name: 'Other infrastructure problems',
        default_department_id: DEPT_OTHER,
      },
    ],
    profiles: [
      {
        id: 'aaaa0000-0000-4000-8000-000000000001',
        email: 'gov@kudla.gov',
        full_name: 'Gov Admin',
        role: 'government_admin',
        account_status: 'active',
      },
      {
        id: 'eeee0000-0000-4000-8000-000000000001',
        email: 'eng.gen.ok@kudla.gov',
        full_name: 'Suhas Gen Infra',
        role: 'engineer',
        department_id: DEPT_GEN_INFRA,
        jurisdiction_id: '22222222-2222-2222-2222-222222222203',
        assigned_jurisdiction: 'Bejai & Lalbagh',
        locality: 'Bejai',
        availability_status: 'available',
        account_status: 'active',
        expertise: 'General Infrastructure Maintenance & Public Amenities',
        max_active_assignments: 4,
      },
      {
        id: 'eeee0000-0000-4000-8000-000000000002',
        email: 'eng.roads@kudla.gov',
        full_name: 'Roads Only Engineer',
        role: 'engineer',
        department_id: DEPT_ROADS,
        jurisdiction_id: '22222222-2222-2222-2222-222222222203',
        assigned_jurisdiction: 'Bejai & Lalbagh',
        locality: 'Bejai',
        availability_status: 'available',
        account_status: 'active',
        expertise: 'Road and Pothole Repair',
        max_active_assignments: 4,
      },
      {
        id: 'eeee0000-0000-4000-8000-000000000003',
        email: 'eng.gen.wrongward@kudla.gov',
        full_name: 'Surathkal Gen Infra Engineer',
        role: 'engineer',
        department_id: DEPT_GEN_INFRA,
        jurisdiction_id: '22222222-2222-2222-2222-222222222205',
        assigned_jurisdiction: 'Surathkal',
        locality: 'Surathkal',
        availability_status: 'available',
        account_status: 'active',
        expertise: 'General Infrastructure',
        max_active_assignments: 4,
      },
      {
        id: 'eeee0000-0000-4000-8000-000000000004',
        email: 'eng.gen.full@kudla.gov',
        full_name: 'Full Capacity Gen Infra Engineer',
        role: 'engineer',
        department_id: DEPT_GEN_INFRA,
        jurisdiction_id: '22222222-2222-2222-2222-222222222203',
        assigned_jurisdiction: 'Bejai & Lalbagh',
        locality: 'Bejai',
        availability_status: 'available',
        account_status: 'active',
        expertise: 'General Infrastructure',
        max_active_assignments: 1,
      },
    ],
    master_issues: [
      {
        id: '8e6fb290-c574-40b7-83c6-157375f2d242',
        issue_code: 'KD-1015',
        title: 'General Infrastructure Maintenance — Bejai',
        description: 'Damaged pedestrian railing & municipal shelter signage',
        category_id: '33333333-3333-3333-3333-333333333313',
        department_id: DEPT_OTHER,
        jurisdiction_id: '22222222-2222-2222-2222-222222222203',
        locality: 'Bejai',
        ward: 'WARD-31',
        status: 'under_analysis',
        verification_status: 'community_verified',
        priority_level: 'medium',
        risk_score: 52,
        report_count: 2,
      },
    ],
    maintenance_teams: [],
    team_members: [],
    work_orders: [],
    work_order_assignments: [],
    repair_requests: [],
    team_skills: [],
    field_engineer_applications: [
      { user_id: 'eeee0000-0000-4000-8000-000000000001', status: 'APPROVED', service_area: 'Bejai' },
      { user_id: 'eeee0000-0000-4000-8000-000000000002', status: 'APPROVED', service_area: 'Bejai' },
      { user_id: 'eeee0000-0000-4000-8000-000000000003', status: 'APPROVED', service_area: 'Surathkal' },
      { user_id: 'eeee0000-0000-4000-8000-000000000004', status: 'APPROVED', service_area: 'Bejai' },
    ],
    field_verification_requests: [
      {
        id: '99990000-0000-4000-8000-000000000001',
        request_code: 'FVR-EXISTING',
        master_issue_id: '77777777-7777-7777-7777-777777777799',
        engineer_id: 'eeee0000-0000-4000-8000-000000000004',
        status: 'assigned',
        created_at: new Date().toISOString(),
      },
    ],
    inspections: [],
    notifications: [],
    audit_logs: [],
    fcm_device_tokens: [],
    reports: [],
  };

  function enrich(table, row) {
    if (!row) return row;
    const copy = { ...row };
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.jurisdiction = db.jurisdictions.find((j) => j.id === row.jurisdiction_id) || null;
    }
    if (table === 'field_verification_requests') {
      copy.master_issue = enrich('master_issues', db.master_issues.find((m) => m.id === row.master_issue_id)) || null;
      copy.engineer = db.profiles.find((p) => p.id === row.engineer_id) || null;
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
          if (f.type === 'in') return f.vals.includes(r[f.col]);
          return true;
        });

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const row = { id: item.id || nextUuid(), created_at: new Date().toISOString(), ...item };
          if (table === 'field_verification_requests' && !row.request_code) row.request_code = `FVR-${seq}`;
          db[table].push(row);
          return enrich(table, row);
        });
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: inserted[0] || null, error: null };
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
      return { data: found, error: null };
    };

    const builder = {
      select() { return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
      update(payload) { state.op = 'update'; state.payload = payload; return builder; },
      eq(col, val) { state.filters.push({ type: 'eq', col, val }); return builder; },
      neq(col, val) { state.filters.push({ type: 'neq', col, val }); return builder; },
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
    DEPT_ROADS,
    DEPT_GEN_INFRA,
    from: (table) => makeBuilder(table),
    rpc: async (fnName) => ({ data: null, error: { code: 'PGRST202', message: `Missing RPC ${fnName}` } }),
    auth: {
      getUser: async (token) => {
        const map = {
          'tok-gov': { id: 'aaaa0000-0000-4000-8000-000000000001', email: 'gov@kudla.gov' },
          'tok-eng-ok': { id: 'eeee0000-0000-4000-8000-000000000001', email: 'eng.gen.ok@kudla.gov' },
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

test('General Infrastructure appears in dropdown, filters eligible engineers strictly, blocks mismatches, and persists assignment', async (t) => {
  if (!supabaseAdmin) {
    t.skip('supabaseAdmin is null');
    return;
  }

  const mock = createGeneralInfraMock();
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

  // 1. General Infrastructure appears dynamically in /api/reference/departments (and inactive departments are excluded)
  const deptRes = await invokeApp('GET', '/api/reference/departments', 'tok-gov');
  assert.equal(deptRes.status, 200);
  const depts = deptRes.json.data.departments;
  const genInfra = depts.find((d) => d.name === 'General Infrastructure');
  assert.ok(genInfra, 'General Infrastructure should be present in department dropdown endpoint');
  assert.equal(genInfra.code, 'DEPT-GEN-INFRA');
  assert.equal(depts.some((d) => d.code === 'DEPT-OLD'), false, 'Inactive departments should be excluded');

  // 2. Selecting General Infrastructure returns ONLY eligible General Infrastructure engineers matching jurisdiction & capacity
  const recsRes = await invokeApp(
    'GET',
    `/api/issues/8e6fb290-c574-40b7-83c6-157375f2d242/staff-recommendations?department_id=${mock.DEPT_GEN_INFRA}`,
    'tok-gov'
  );
  assert.equal(recsRes.status, 200);
  assert.equal(recsRes.json.data.department.name, 'General Infrastructure');

  const wfB = recsRes.json.data.workflow_b_field_engineers;
  assert.equal(wfB.eligible.length, 1);
  assert.equal(wfB.eligible[0].engineer_id, 'eeee0000-0000-4000-8000-000000000001');
  assert.equal(wfB.eligible[0].department_name, 'General Infrastructure');

  // 3. Unrelated department, jurisdiction mismatch, and full-capacity engineers are excluded with accurate reasons
  const roadsInel = wfB.ineligible.find((e) => e.engineer_id === 'eeee0000-0000-4000-8000-000000000002');
  const wrongWardInel = wfB.ineligible.find((e) => e.engineer_id === 'eeee0000-0000-4000-8000-000000000003');
  const fullCapInel = wfB.ineligible.find((e) => e.engineer_id === 'eeee0000-0000-4000-8000-000000000004');
  assert.match(roadsInel.failure_reasons.join(' '), /Department mismatch/i);
  assert.match(wrongWardInel.failure_reasons.join(' '), /Jurisdiction mismatch/i);
  assert.match(fullCapInel.failure_reasons.join(' '), /capacity/i);

  // 4. Attempting to assign Roads-only engineer under General Infrastructure fails & leaves issue department unchanged
  const badAssign = await invokeApp('POST', '/api/issues/8e6fb290-c574-40b7-83c6-157375f2d242/request-additional-info', 'tok-gov', {
    department_id: mock.DEPT_GEN_INFRA,
    engineer_id: 'eeee0000-0000-4000-8000-000000000002',
    requested_info_details: 'Inspect railing bolts and shelter foundation',
  });
  assert.equal(badAssign.status, 400);
  assert.match(badAssign.json.message, /Department mismatch/i);
  assert.equal(mock.db.master_issues[0].department_id, '11111111-1111-1111-1111-111111111107');

  // 5. Assigning the eligible General Infrastructure engineer succeeds, persists request & aligns issue department
  const okAssign = await invokeApp('POST', '/api/issues/8e6fb290-c574-40b7-83c6-157375f2d242/request-additional-info', 'tok-gov', {
    department_id: mock.DEPT_GEN_INFRA,
    engineer_id: 'eeee0000-0000-4000-8000-000000000001',
    requested_info_details: 'Inspect railing bolts and shelter foundation',
  });
  assert.equal(okAssign.status, 201);
  assert.equal(mock.db.master_issues[0].department_id, mock.DEPT_GEN_INFRA);
  assert.equal(okAssign.json.data.request.engineer_id, 'eeee0000-0000-4000-8000-000000000001');

  // 6. Assigned General Infrastructure engineer sees the task in GET /api/inspections/requests and receives a notification
  const engTasksRes = await invokeApp('GET', '/api/inspections/requests', 'tok-eng-ok');
  assert.equal(engTasksRes.status, 200);
  const myTask = engTasksRes.json.data.requests.find((r) => r.master_issue_id === '8e6fb290-c574-40b7-83c6-157375f2d242');
  assert.ok(myTask, 'Assigned General Infrastructure engineer receives the verification task');
  const engNotif = mock.db.notifications.find((n) => n.user_id === 'eeee0000-0000-4000-8000-000000000001');
  assert.ok(engNotif, 'Assigned General Infrastructure engineer receives notification');
});
