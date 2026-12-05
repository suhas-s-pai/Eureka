import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';
import {
  evaluateTeamLeaderCandidates,
  evaluateFieldEngineerCandidates,
} from '../src/services/staffRecommendationService.js';

function createStaffAssignmentMockDb() {
  let seq = 5000;
  const nextId = () => {
    seq += 1;
    return `00000000-0000-4000-9600-${String(seq).padStart(12, '0')}`;
  };

  const deptRoads = '11111111-1111-4111-8111-111111111101';
  const deptDrain = '11111111-1111-4111-8111-111111111102';
  const jurisHampankatta = '22222222-2222-4222-8222-222222222201';
  const jurisSurathkal = '22222222-2222-4222-8222-222222222202';

  const db = {
    departments: [
      { id: deptRoads, name: 'Roads & Public Works', code: 'DEPT-ROADS' },
      { id: deptDrain, name: 'Drainage & Sanitation', code: 'DEPT-DRAIN' },
    ],
    jurisdictions: [
      {
        id: jurisHampankatta,
        name: 'Hampankatta Ward',
        code: 'WARD-HMP',
        authority_name: 'Mangalore City Corporation',
        locality_names: ['Hampankatta', 'Falnir', 'Attavar'],
      },
      {
        id: jurisSurathkal,
        name: 'Surathkal Zone',
        code: 'ZONE-SRT',
        authority_name: 'Mangalore City Corporation',
        locality_names: ['Surathkal', 'NITK'],
      },
    ],
    issue_categories: [
      {
        id: '33333333-3333-4333-8333-333333333301',
        slug: 'roads-potholes',
        name: 'Roads and potholes',
        default_department_id: deptRoads,
      },
    ],
    profiles: [
      {
        id: 'aaaa0000-0000-4000-8000-000000000001',
        email: 'officer1@kudla.gov',
        full_name: 'Officer One',
        role: 'department_officer',
        account_status: 'active',
      },
      {
        id: 'aaaa0000-0000-4000-8000-000000000002',
        email: 'officer2@kudla.gov',
        full_name: 'Officer Two',
        role: 'government_admin',
        account_status: 'active',
      },
      // Eligible Team Leader 1 (Roads, Hampankatta, active, capacity 1)
      {
        id: 'bbbb0000-0000-4000-8000-000000000001',
        email: 'leader.elig@kudla.in',
        full_name: 'Ramesh Naik',
        role: 'contractor',
        department_id: deptRoads,
        assigned_jurisdiction: 'Hampankatta Ward',
        assigned_jurisdiction_ids: [jurisHampankatta],
        availability_status: 'available',
        account_status: 'active',
        max_active_assignments: 5,
        skills: ['Hot-mix asphalt pothole repair'],
      },
      // Leader with only 3 workers (fails when required = 5)
      {
        id: 'bbbb0000-0000-4000-8000-000000000002',
        email: 'leader.smallcrew@kudla.in',
        full_name: 'Mohan Rao',
        role: 'contractor',
        department_id: deptRoads,
        assigned_jurisdiction: 'Hampankatta Ward',
        assigned_jurisdiction_ids: [jurisHampankatta],
        availability_status: 'available',
        account_status: 'active',
        max_active_assignments: 5,
      },
      // Wrong Department Leader
      {
        id: 'bbbb0000-0000-4000-8000-000000000003',
        email: 'leader.drain@kudla.in',
        full_name: 'Santhosh Drain',
        role: 'contractor',
        department_id: deptDrain,
        assigned_jurisdiction: 'Hampankatta Ward',
        availability_status: 'available',
        account_status: 'active',
      },
      // Wrong Jurisdiction Leader
      {
        id: 'bbbb0000-0000-4000-8000-000000000004',
        email: 'leader.surathkal@kudla.in',
        full_name: 'Kiran Surathkal',
        role: 'contractor',
        department_id: deptRoads,
        assigned_jurisdiction: 'Surathkal Zone',
        assigned_jurisdiction_ids: [jurisSurathkal],
        availability_status: 'available',
        account_status: 'active',
      },
      // Blocked / Inactive Leader
      {
        id: 'bbbb0000-0000-4000-8000-000000000005',
        email: 'leader.blocked@kudla.in',
        full_name: 'Blocked Leader',
        role: 'contractor',
        department_id: deptRoads,
        assigned_jurisdiction: 'Hampankatta Ward',
        availability_status: 'available',
        account_status: 'suspended',
        block_reason: 'Under suspension',
      },
      // At Capacity Leader
      {
        id: 'bbbb0000-0000-4000-8000-000000000006',
        email: 'leader.full@kudla.in',
        full_name: 'Full Capacity Leader',
        role: 'contractor',
        department_id: deptRoads,
        assigned_jurisdiction: 'Hampankatta Ward',
        availability_status: 'available',
        account_status: 'active',
        max_active_assignments: 1,
      },
      // 5 workers for Eligible Team 1
      ...[1, 2, 3, 4, 5].map((n) => ({
        id: `cccc0000-0000-4000-8000-00000000000${n}`,
        email: `w1.${n}@kudla.in`,
        full_name: `Worker A${n}`,
        role: 'contractor',
        department_id: deptRoads,
        availability_status: 'available',
        account_status: 'active',
      })),
      // 3 workers for Small Team 2 (+ 1 blocked worker who must NOT be counted!)
      ...[1, 2, 3].map((n) => ({
        id: `dddd0000-0000-4000-8000-00000000000${n}`,
        email: `w2.${n}@kudla.in`,
        full_name: `Worker B${n}`,
        role: 'contractor',
        department_id: deptRoads,
        availability_status: 'available',
        account_status: 'active',
      })),
      {
        id: 'dddd0000-0000-4000-8000-000000000009',
        email: 'w2.blocked@kudla.in',
        full_name: 'Blocked Worker',
        role: 'contractor',
        department_id: deptRoads,
        availability_status: 'available',
        account_status: 'suspended',
      },
      // Eligible Field Engineer
      {
        id: 'eeee0000-0000-4000-8000-000000000001',
        email: 'eng.elig@kudla.gov',
        full_name: 'Eng. Kavitha Roads',
        role: 'engineer',
        department_id: deptRoads,
        assigned_jurisdiction: 'Hampankatta Ward',
        assigned_jurisdiction_ids: [jurisHampankatta],
        availability_status: 'available',
        account_status: 'active',
        max_active_assignments: 3,
        expertise: 'Roads and potholes structural inspection',
      },
      // At-Capacity Field Engineer
      {
        id: 'eeee0000-0000-4000-8000-000000000002',
        email: 'eng.full@kudla.gov',
        full_name: 'Eng. Full Load',
        role: 'engineer',
        department_id: deptRoads,
        assigned_jurisdiction: 'Hampankatta Ward',
        assigned_jurisdiction_ids: [jurisHampankatta],
        availability_status: 'available',
        account_status: 'active',
        max_active_assignments: 1,
      },
    ],
    maintenance_teams: [
      {
        id: '44440000-0000-4000-8000-000000000001',
        name: 'Hampankatta Rapid Road Crew',
        leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        service_area: 'Hampankatta Ward, Falnir',
        team_type: 'government',
        approval_status: 'approved',
        is_suspended: false,
        status: 'available',
        capacity_jobs: 1, // capacity = 1 so simultaneous test verifies concurrency cap!
        active_jobs_count: 0,
        completed_jobs_count: 12,
        expertise: 'Roads and potholes asphalt repair',
      },
      {
        id: '44440000-0000-4000-8000-000000000002',
        name: 'Small 3-Worker Road Crew',
        leader_id: 'bbbb0000-0000-4000-8000-000000000002',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        service_area: 'Hampankatta Ward',
        team_type: 'government',
        approval_status: 'approved',
        is_suspended: false,
        status: 'available',
        capacity_jobs: 4,
        active_jobs_count: 0,
      },
      {
        id: '44440000-0000-4000-8000-000000000003',
        name: 'Drainage Team Hampankatta',
        leader_id: 'bbbb0000-0000-4000-8000-000000000003',
        department_id: deptDrain,
        jurisdiction_id: jurisHampankatta,
        service_area: 'Hampankatta Ward',
        approval_status: 'approved',
        status: 'available',
        capacity_jobs: 4,
        active_jobs_count: 0,
      },
      {
        id: '44440000-0000-4000-8000-000000000004',
        name: 'Surathkal Road Crew',
        leader_id: 'bbbb0000-0000-4000-8000-000000000004',
        department_id: deptRoads,
        jurisdiction_id: jurisSurathkal,
        service_area: 'Surathkal Zone',
        approval_status: 'approved',
        status: 'available',
        capacity_jobs: 4,
        active_jobs_count: 0,
      },
      {
        id: '44440000-0000-4000-8000-000000000005',
        name: 'Blocked Leader Crew',
        leader_id: 'bbbb0000-0000-4000-8000-000000000005',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        service_area: 'Hampankatta Ward',
        approval_status: 'approved',
        status: 'available',
        capacity_jobs: 4,
        active_jobs_count: 0,
      },
      {
        id: '44440000-0000-4000-8000-000000000006',
        name: 'At-Capacity Leader Crew',
        leader_id: 'bbbb0000-0000-4000-8000-000000000006',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        service_area: 'Hampankatta Ward',
        approval_status: 'approved',
        status: 'available',
        capacity_jobs: 1,
        active_jobs_count: 1,
      },
    ],
    team_members: [
      ...[1, 2, 3, 4, 5].map((n) => ({
        id: `tm-a-${n}`,
        team_id: '44440000-0000-4000-8000-000000000001',
        user_id: `cccc0000-0000-4000-8000-00000000000${n}`,
        role_in_team: 'member',
        status: 'active',
        department_id: deptRoads,
      })),
      ...[1, 2, 3].map((n) => ({
        id: `tm-b-${n}`,
        team_id: '44440000-0000-4000-8000-000000000002',
        user_id: `dddd0000-0000-4000-8000-00000000000${n}`,
        role_in_team: 'member',
        status: 'active',
        department_id: deptRoads,
      })),
      {
        id: 'tm-b-blocked',
        team_id: '44440000-0000-4000-8000-000000000002',
        user_id: 'dddd0000-0000-4000-8000-000000000009',
        role_in_team: 'member',
        status: 'active',
        department_id: deptRoads,
      },
    ],
    team_skills: [
      { id: 'ts-1', team_id: '44440000-0000-4000-8000-000000000001', skill_name: 'Roads and potholes resurfacing' },
    ],
    field_engineer_applications: [],
    master_issues: [
      {
        id: '55550000-0000-4000-8000-000000000001',
        issue_code: 'KD-7001',
        title: 'Critical Bus Bay Pothole Hampankatta',
        description: 'Large road crater near bus stand.',
        category_id: '33333333-3333-4333-8333-333333333301',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        locality: 'Hampankatta',
        ward: 'Hampankatta Ward',
        status: 'under_analysis',
        verification_status: 'unverified',
        priority_level: 'high',
        is_emergency: true, // demands 5 workers by default!
        risk_score: 86,
        evidence_confidence: 80,
        report_count: 2,
      },
      {
        id: '55550000-0000-4000-8000-000000000002',
        issue_code: 'KD-7002',
        title: 'Second Hampankatta Sinkhole',
        description: 'Secondary depression near Falnir.',
        category_id: '33333333-3333-4333-8333-333333333301',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        locality: 'Hampankatta',
        ward: 'Hampankatta Ward',
        status: 'under_analysis',
        verification_status: 'unverified',
        priority_level: 'high',
        is_emergency: false,
        risk_score: 75,
        evidence_confidence: 78,
        report_count: 2,
      },
      {
        id: '55550000-0000-4000-8000-000000000003',
        issue_code: 'KD-7003',
        title: 'Additional Info Pothole Check',
        description: 'Requires curb height and utility check.',
        category_id: '33333333-3333-4333-8333-333333333301',
        department_id: deptRoads,
        jurisdiction_id: jurisHampankatta,
        locality: 'Hampankatta',
        ward: 'Hampankatta Ward',
        status: 'under_analysis',
        verification_status: 'unverified',
        priority_level: 'medium',
        is_emergency: false,
        risk_score: 60,
        evidence_confidence: 65,
        report_count: 2,
      },
    ],
    reports: [
      { id: 'r-1', master_issue_id: '55550000-0000-4000-8000-000000000001', reporter_id: 'cit-1' },
      { id: 'r-2', master_issue_id: '55550000-0000-4000-8000-000000000001', reporter_id: 'cit-2' },
    ],
    issue_reports: [],
    field_verification_requests: [
      // Pre-existing active task filling eng.full's capacity (max = 1)
      {
        id: 'fvr-existing-full-eng',
        request_code: 'INS-999',
        master_issue_id: '55550000-0000-4000-8000-999999999999',
        engineer_id: 'eeee0000-0000-4000-8000-000000000002',
        status: 'assigned',
      },
    ],
    inspections: [],
    work_orders: [],
    work_order_assignments: [],
    repair_requests: [],
    evidence_analysis: [],
    notifications: [],
    device_tokens: [],
    fcm_delivery_logs: [],
    audit_logs: [],
    risk_assessments: [],
    report_media: [],
  };

  function enrichRow(table, row) {
    if (!row) return row;
    const copy = { ...row };
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.jurisdiction = db.jurisdictions.find((j) => j.id === row.jurisdiction_id) || null;
      copy.inspections = db.inspections.filter((i) => i.master_issue_id === row.id);
      copy.work_orders = db.work_orders.filter((w) => w.master_issue_id === row.id);
    }
    if (table === 'maintenance_teams') {
      copy.department = db.departments.find((d) => d.id === row.department_id) || null;
      copy.jurisdiction = db.jurisdictions.find((j) => j.id === row.jurisdiction_id) || null;
    }
    if (table === 'field_verification_requests') {
      copy.master_issue = db.master_issues.find((m) => m.id === row.master_issue_id) || null;
      copy.engineer = db.profiles.find((p) => p.id === row.engineer_id) || null;
      copy.team_leader = db.profiles.find((p) => p.id === row.team_leader_id) || null;
      copy.team = db.maintenance_teams.find((t) => t.id === row.team_id) || null;
      copy.inspection = db.inspections.find((i) => i.id === row.inspection_id) || null;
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
          if (f.type === 'in') return f.vals.includes(r[f.col]);
          return true;
        });

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const row = { id: item.id || nextId(), created_at: new Date().toISOString(), ...item };
          if (table === 'field_verification_requests' && !row.request_code) row.request_code = `INS-${seq}`;
          rows.push(row);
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
      return { data: found, error: null };
    };

    const builder = {
      select() { return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
      update(payload) { state.op = 'update'; state.payload = payload; return builder; },
      eq(col, val) { state.filters.push({ type: 'eq', col, val }); return builder; },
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
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'No RPC in unit mock' } }),
    auth: {
      getUser: async (token) => {
        const map = {
          'token-off1': { id: 'aaaa0000-0000-4000-8000-000000000001', email: 'officer1@kudla.gov' },
          'token-off2': { id: 'aaaa0000-0000-4000-8000-000000000002', email: 'officer2@kudla.gov' },
          'token-leader': { id: 'bbbb0000-0000-4000-8000-000000000001', email: 'leader.elig@kudla.in' },
          'token-eng': { id: 'eeee0000-0000-4000-8000-000000000001', email: 'eng.elig@kudla.gov' },
          'token-worker-a1': { id: 'cccc0000-0000-4000-8000-000000000001', email: 'w1.1@kudla.in' },
          'token-worker-b1': { id: 'dddd0000-0000-4000-8000-000000000001', email: 'w2.1@kudla.in' },
        };
        const u = map[token];
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'Invalid' } };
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
    const resHeaders = {};
    const res = new EventEmitter();
    res.statusCode = 200;
    res.locals = {};
    res.setHeader = (k, v) => { resHeaders[k.toLowerCase()] = v; };
    res.getHeader = (k) => resHeaders[k.toLowerCase()];
    res.removeHeader = (k) => { delete resHeaders[k.toLowerCase()]; };
    res.writeHead = (code, hdrs = {}) => {
      res.statusCode = code;
      for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
      return res;
    };
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed = text;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* ignore */ }
      resolve({ status: res.statusCode, body: parsed, headers: resHeaders });
      res.emit('finish');
    };
    app.handle(req, res, reject);
  });
}

function installMock(mock) {
  const orig = { from: supabaseAdmin.from, auth: supabaseAdmin.auth, rpc: supabaseAdmin.rpc };
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth = mock.auth;
  supabaseAdmin.rpc = mock.rpc;
  return () => {
    supabaseAdmin.from = orig.from;
    supabaseAdmin.auth = orig.auth;
    supabaseAdmin.rpc = orig.rpc;
  };
}

test('Recommendation engine filters department, jurisdiction, worker count, capacity, and blocked status accurately', () => {
  const mock = createStaffAssignmentMockDb();
  const issue = {
    ...mock.db.master_issues[0],
    category: mock.db.issue_categories[0],
    department: mock.db.departments[0],
    jurisdiction: mock.db.jurisdictions[0],
  };

  const res = evaluateTeamLeaderCandidates({
    issue,
    teams: mock.db.maintenance_teams.map((t) => ({
      ...t,
      department: mock.db.departments.find((d) => d.id === t.department_id),
      jurisdiction: mock.db.jurisdictions.find((j) => j.id === t.jurisdiction_id),
    })),
    teamMembers: mock.db.team_members,
    profiles: mock.db.profiles,
    teamSkills: mock.db.team_skills,
    requiredWorkers: 5,
  });

  // Only team 1 (5 eligible active workers, right dept, right jurisdiction, active leader, capacity 1) passes!
  assert.equal(res.eligible.length, 1);
  assert.equal(res.eligible[0].team_id, '44440000-0000-4000-8000-000000000001');
  assert.equal(res.eligible[0].is_recommended, true);
  assert.equal(res.eligible[0].available_workers, 5);
  assert.equal(res.eligible[0].required_workers, 5);

  const byId = new Map(res.ineligible.map((c) => [c.team_id, c]));
  // Small crew has 3 active workers (+ 1 blocked ignored) < 5 required -> blocked
  assert.equal(byId.get('44440000-0000-4000-8000-000000000002').available_workers, 3);
  assert.ok(byId.get('44440000-0000-4000-8000-000000000002').failure_reasons.some((r) => r.includes('Insufficient workers')));
  assert.ok(byId.get('44440000-0000-4000-8000-000000000003').failure_reasons.some((r) => r.includes('Department mismatch')));
  assert.ok(byId.get('44440000-0000-4000-8000-000000000004').failure_reasons.some((r) => r.includes('Jurisdiction mismatch')));
  assert.ok(byId.get('44440000-0000-4000-8000-000000000005').failure_reasons.some((r) => r.includes('suspended')));
  assert.ok(byId.get('44440000-0000-4000-8000-000000000006').failure_reasons.some((r) => r.includes('at capacity')));

  // Never fabricates workers if team_members is empty
  const zeroWorkersRes = evaluateTeamLeaderCandidates({
    issue,
    teams: [mock.db.maintenance_teams[0]],
    teamMembers: [],
    profiles: mock.db.profiles,
    requiredWorkers: 2,
  });
  assert.equal(zeroWorkersRes.eligible.length, 0);
  assert.equal(zeroWorkersRes.ineligible[0].available_workers, 0);

  // Field engineer filter
  const engRes = evaluateFieldEngineerCandidates({
    issue,
    profiles: mock.db.profiles,
    verificationRequests: mock.db.field_verification_requests,
    departments: mock.db.departments,
  });
  assert.equal(engRes.eligible.length, 1);
  assert.equal(engRes.eligible[0].engineer_id, 'eeee0000-0000-4000-8000-000000000001');
  assert.equal(engRes.ineligible.length, 1);
  assert.ok(engRes.ineligible[0].failure_reasons[0].includes('capacity'));
});

test('Server blocks invalid Workflow A/B assignments, enforces simultaneous concurrency cap, and exposes findings in original report', async () => {
  const mock = createStaffAssignmentMockDb();
  const restore = installMock(mock);
  try {
    // Scenarios 2, 3, 4, 5, 6: Blocked invalid team leader assignments
    for (const [teamId, leaderId] of [
      ['44440000-0000-4000-8000-000000000002', 'bbbb0000-0000-4000-8000-000000000002'], // 3/5 workers
      ['44440000-0000-4000-8000-000000000003', 'bbbb0000-0000-4000-8000-000000000003'], // wrong dept
      ['44440000-0000-4000-8000-000000000004', 'bbbb0000-0000-4000-8000-000000000004'], // wrong jurisdiction
      ['44440000-0000-4000-8000-000000000005', 'bbbb0000-0000-4000-8000-000000000005'], // suspended leader
      ['44440000-0000-4000-8000-000000000006', 'bbbb0000-0000-4000-8000-000000000006'], // at capacity
    ]) {
      const blocked = await invokeApp('POST', '/api/issues/55550000-0000-4000-8000-000000000001/proceed-verification', 'token-off1', {
        team_id: teamId,
        team_leader_id: leaderId,
        required_workers: 5,
        reason: 'Verify crater dimensions and traffic impact',
      });
      assert.ok([400, 409].includes(blocked.status), `Expected 400/409, got ${blocked.status}`);
    }

    // Scenario 9: Simultaneous assignments by two officers against Team 1 (capacity = 1) -> ONLY ONE succeeds!
    const [res1, res2] = await Promise.all([
      invokeApp('POST', '/api/issues/55550000-0000-4000-8000-000000000001/proceed-verification', 'token-off1', {
        team_id: '44440000-0000-4000-8000-000000000001',
        team_leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        required_workers: 5,
        reason: 'Officer 1 concurrent verification assignment',
      }),
      invokeApp('POST', '/api/issues/55550000-0000-4000-8000-000000000002/proceed-verification', 'token-off2', {
        team_id: '44440000-0000-4000-8000-000000000001',
        team_leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        required_workers: 3,
        reason: 'Officer 2 concurrent verification assignment',
      }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    const winningRes = res1.status === 201 ? res1 : res2;
    const reqId = winningRes.body.data.request.id;
    const winningIssueId = winningRes.body.data.request.master_issue_id;

    // Notifications created for team leader & crew
    assert.ok(mock.db.notifications.some((n) => n.user_id === 'bbbb0000-0000-4000-8000-000000000001'));

    // Scenario 10: Team leader submits verification findings -> visible on original report & officer notified
    const progRes = await invokeApp('PATCH', `/api/inspections/requests/${reqId}/team-progress`, 'token-leader', {
      status: 'findings_submitted',
      findings_summary: 'Verified 1.5m x 0.9m pothole depth 18cm with sub-base failure.',
      latitude: 12.8704,
      longitude: 74.8436,
    });
    assert.equal(progRes.status, 200);
    assert.ok(mock.db.notifications.some((n) => n.user_id === 'aaaa0000-0000-4000-8000-000000000001' && n.title.includes('Verification Findings Submitted')));

    const detailRes = await invokeApp('GET', `/api/issues/${winningIssueId}`, 'token-off1');
    assert.equal(detailRes.status, 200);
    assert.ok(detailRes.body.data.verification_requests.some((v) => v.findings_summary?.includes('sub-base failure')));

    // Scenario 7 & 8: Field Engineer Additional Info blocked when at capacity, succeeds when eligible
    const engBlocked = await invokeApp('POST', '/api/issues/55550000-0000-4000-8000-000000000003/request-additional-info', 'token-off1', {
      engineer_id: 'eeee0000-0000-4000-8000-000000000002',
      requested_info_details: 'Measure utility conduit depth below slab.',
    });
    assert.equal(engBlocked.status, 409);

    const engOk = await invokeApp('POST', '/api/issues/55550000-0000-4000-8000-000000000003/request-additional-info', 'token-off1', {
      engineer_id: 'eeee0000-0000-4000-8000-000000000001',
      requested_info_details: 'Measure utility conduit depth below slab.',
    });
    assert.equal(engOk.status, 201);
    const infoReqId = engOk.body.data.request.id;

    // Scenario 11: Field engineer submits report -> appears in original report and NEVER auto-verifies issue
    const inspRes = await invokeApp('POST', '/api/inspections', 'token-eng', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      verification_request_id: infoReqId,
      inspection_type: 'field',
      physical_observations: 'Measured conduit 45cm deep below eroded wearing course.',
      recommended_method: 'Excavate carefully and compact GSB layer',
      actual_latitude: 12.8705,
      actual_longitude: 74.8438,
    });
    assert.equal(inspRes.status, 201);

    const infoDetail = await invokeApp('GET', '/api/issues/55550000-0000-4000-8000-000000000003', 'token-off1');
    assert.equal(infoDetail.status, 200);
    assert.notEqual(infoDetail.body.data.issue.status, 'verified');
    assert.ok(infoDetail.body.data.issue.inspections.some((i) => i.physical_observations.includes('Measured conduit 45cm')));
  } finally {
    restore();
  }
});

test('Regression: GET /api/resources/teams and POST /api/issues/:id/verify handle PostgREST PGRST200/PGRST204/PGRST205 without 500 errors', async () => {
  const mock = createStaffAssignmentMockDb();
  const baseFrom = mock.from;

  mock.from = (table) => {
    const inner = baseFrom(table);
    return {
      ...inner,
      select(str = '*', opts) {
        if (table === 'maintenance_teams' && String(str).includes('team_members')) {
          const errBuilder = {
            order() { return errBuilder; },
            then(resolve) {
              return resolve({
                data: null,
                error: {
                  code: 'PGRST200',
                  message: "Could not find a relationship between 'maintenance_teams' and 'team_members' in the schema cache",
                },
              });
            },
          };
          return errBuilder;
        }
        if (table === 'team_members' || table === 'repair_requests') {
          const errBuilder = {
            order() { return errBuilder; },
            then(resolve) {
              return resolve({ data: null, error: { code: 'PGRST205', message: `Could not find table 'public.${table}'` } });
            },
          };
          return errBuilder;
        }
        return inner.select(str, opts);
      },
      update(payload) {
        if (table === 'master_issues' && 'verification_notes' in (payload || {})) {
          const errBuilder = {
            eq() { return errBuilder; },
            select() { return errBuilder; },
            single() {
              return Promise.resolve({
                data: null,
                error: {
                  code: 'PGRST204',
                  message: "Could not find the 'verification_notes' column of 'master_issues' in the schema cache",
                },
              });
            },
          };
          return errBuilder;
        }
        return inner.update(payload);
      },
      insert(payload) {
        if (table === 'notifications' && 'metadata' in (payload || {})) {
          const errBuilder = {
            select() { return errBuilder; },
            single() {
              return Promise.resolve({
                data: null,
                error: {
                  code: 'PGRST204',
                  message: "Could not find the 'metadata' column of 'notifications' in the schema cache",
                },
              });
            },
          };
          return errBuilder;
        }
        return inner.insert(payload);
      },
    };
  };

  const restore = installMock(mock);
  try {
    const teamsRes = await invokeApp('GET', '/api/resources/teams', 'token-off1');
    assert.equal(teamsRes.status, 200);
    assert.ok(Array.isArray(teamsRes.body.data.teams));
    assert.equal(teamsRes.body.data.schema_warnings.team_members_available, false);
    assert.equal(teamsRes.body.data.schema_warnings.repair_requests_available, false);

    const verifyRes = await invokeApp('POST', '/api/issues/55550000-0000-4000-8000-000000000001/verify', 'token-off1', {
      decision: 'needs_info',
      notes: 'Please confirm streetlight pole number and junction visibility.',
    });
    assert.equal(verifyRes.status, 200);
    assert.ok(verifyRes.headers['x-request-id']);
    assert.equal(verifyRes.body.data.verification_notes_persisted, false);
    assert.equal(verifyRes.body.data.issue.status, 'awaiting_verification');
    assert.equal(verifyRes.body.data.issue.verification_status, 'urgent_verification_needed');
    assert.ok(mock.db.notifications.some((n) => n.user_id === 'cit-1' && n.title.includes('Additional Details Requested')));
  } finally {
    restore();
  }
});

test('Missing core maintenance_teams table returns 503 with correlation ID instead of fake empty 200', async () => {
  const mock = createStaffAssignmentMockDb();
  const baseFrom = mock.from;
  mock.from = (table) => {
    const inner = baseFrom(table);
    if (table !== 'maintenance_teams') return inner;
    return {
      ...inner,
      select() {
        const errBuilder = {
          order() { return errBuilder; },
          then(resolve) {
            return resolve({
              data: null,
              error: { code: 'PGRST205', message: "Could not find table 'public.maintenance_teams'" },
            });
          },
        };
        return errBuilder;
      },
    };
  };
  const restore = installMock(mock);
  try {
    const res = await invokeApp('GET', '/api/resources/teams', 'token-off1');
    assert.equal(res.status, 503);
    assert.ok(res.headers['x-request-id']);
    assert.equal(res.body.request_id, res.headers['x-request-id']);
    assert.equal(res.body.success, false);
  } finally {
    restore();
  }
});

test('Fallback assignment reserves leader/team/worker capacity, exposes task only to assigned crew workers, and releases idempotently', async () => {
  const mock = createStaffAssignmentMockDb();
  const restore = installMock(mock);
  try {
    const assignRes = await invokeApp(
      'POST',
      '/api/issues/55550000-0000-4000-8000-000000000001/proceed-verification',
      'token-off1',
      {
        team_id: '44440000-0000-4000-8000-000000000001',
        team_leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        reason: 'Assign full rapid road crew to critical bus bay pothole verification',
      }
    );
    assert.equal(assignRes.status, 201);
    const createdReq = assignRes.body.data.request;
    assert.equal(createdReq.capacity_reserved, true);
    assert.equal(createdReq.assigned_worker_ids.length, 5);

    const getLeader = () => mock.db.profiles.find((p) => p.id === 'bbbb0000-0000-4000-8000-000000000001');
    const getTeam = () => mock.db.maintenance_teams.find((t) => t.id === '44440000-0000-4000-8000-000000000001');
    assert.equal(getLeader().active_assignments_count, 1);
    assert.equal(getTeam().active_jobs_count, 1);

    const committedWorkers = mock.db.team_members.filter(
      (m) => m.team_id === '44440000-0000-4000-8000-000000000001' && m.status === 'committed'
    );
    assert.equal(committedWorkers.length, 5);

    // Assigned crew worker sees their authorized verification request; unrelated worker sees 0
    const workerA1Res = await invokeApp('GET', '/api/inspections/requests', 'token-worker-a1');
    assert.equal(workerA1Res.status, 200);
    assert.equal(workerA1Res.body.data.requests.length, 1);
    assert.equal(workerA1Res.body.data.requests[0].id, createdReq.id);

    const workerB1Res = await invokeApp('GET', '/api/inspections/requests', 'token-worker-b1');
    assert.equal(workerB1Res.status, 200);
    assert.equal(workerB1Res.body.data.requests.length, 0);

    // Cancelling twice must release capacity ONLY ONCE and keep counts at 0 (never negative)
    const cancel1 = await invokeApp(
      'PATCH',
      `/api/inspections/requests/${createdReq.id}/status`,
      'token-off1',
      { status: 'cancelled', reason: 'Issue closed before site dispatch' }
    );
    assert.equal(cancel1.status, 200);
    assert.equal(getLeader().active_assignments_count, 0);
    assert.equal(getTeam().active_jobs_count, 0);
    assert.equal(
      mock.db.team_members.filter((m) => m.team_id === '44440000-0000-4000-8000-000000000001' && m.status === 'active').length,
      5
    );

    const cancel2 = await invokeApp(
      'PATCH',
      `/api/inspections/requests/${createdReq.id}/status`,
      'token-off1',
      { status: 'cancelled', reason: 'Duplicate cancel call check' }
    );
    assert.equal(cancel2.status, 200);
    assert.equal(getLeader().active_assignments_count, 0);
    assert.equal(getTeam().active_jobs_count, 0);
  } finally {
    restore();
  }
});

test('Team leader submitting verification findings releases reserved capacity cleanly', async () => {
  const mock = createStaffAssignmentMockDb();
  const restore = installMock(mock);
  try {
    const assignRes = await invokeApp(
      'POST',
      '/api/issues/55550000-0000-4000-8000-000000000002/proceed-verification',
      'token-off1',
      {
        team_id: '44440000-0000-4000-8000-000000000001',
        team_leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        reason: 'Field inspection for secondary Falnir depression',
      }
    );
    assert.equal(assignRes.status, 201);
    const reqId = assignRes.body.data.request.id;

    const getLeader = () => mock.db.profiles.find((p) => p.id === 'bbbb0000-0000-4000-8000-000000000001');
    const getTeam = () => mock.db.maintenance_teams.find((t) => t.id === '44440000-0000-4000-8000-000000000001');
    assert.equal(getLeader().active_assignments_count, 1);
    assert.equal(getTeam().active_jobs_count, 1);

    const submitRes = await invokeApp(
      'PATCH',
      `/api/inspections/requests/${reqId}/team-progress`,
      'token-off1',
      {
        status: 'findings_submitted',
        progress_percent: 100,
        findings_summary: 'Verified subsidence 2.5m x 1.2m; sub-base washout confirmed on site.',
      }
    );
    assert.equal(submitRes.status, 200);
    assert.equal(getLeader().active_assignments_count, 0);
    assert.equal(getTeam().active_jobs_count, 0);
    assert.equal(
      mock.db.team_members.filter((m) => m.team_id === '44440000-0000-4000-8000-000000000001' && m.status === 'committed').length,
      0
    );
  } finally {
    restore();
  }
});

test('Atomic Postgres RPC path invokes assign_team_leader_verification_atomic, assign_field_engineer_info_atomic, and release_staff_assignment_capacity_atomic', async () => {
  const mock = createStaffAssignmentMockDb();
  const rpcCalls = [];
  let rejectTeamAtomic = false;

  mock.rpc = async (fnName, params) => {
    rpcCalls.push({ fnName, params });
    if (fnName === 'assign_team_leader_verification_atomic') {
      if (rejectTeamAtomic) {
        return { data: [{ allowed: false, reason: 'Maintenance team at capacity' }], error: null };
      }
      const newReq = {
        id: '99990000-0000-4000-8000-000000000101',
        request_code: 'INS-RPC-1',
        master_issue_id: params.p_master_issue_id,
        team_id: params.p_team_id,
        team_leader_id: params.p_team_leader_id,
        assigned_worker_ids: params.p_assigned_worker_ids,
        required_workers: params.p_required_workers,
        status: 'assigned',
        capacity_reserved: true,
        capacity_released_at: null,
      };
      mock.db.field_verification_requests.push(newReq);
      return {
        data: [{ allowed: true, reason: 'OK', request_id: newReq.id, request_code: newReq.request_code, reserved_worker_ids: newReq.assigned_worker_ids }],
        error: null,
      };
    }
    if (fnName === 'assign_field_engineer_info_atomic') {
      const newReq = {
        id: '99990000-0000-4000-8000-000000000102',
        request_code: 'INS-RPC-2',
        master_issue_id: params.p_master_issue_id,
        engineer_id: params.p_engineer_id,
        assignment_kind: 'additional_info',
        status: 'assigned',
        capacity_reserved: true,
        capacity_released_at: null,
      };
      mock.db.field_verification_requests.push(newReq);
      return {
        data: [{ allowed: true, reason: 'OK', request_id: newReq.id, request_code: newReq.request_code }],
        error: null,
      };
    }
    if (fnName === 'release_staff_assignment_capacity_atomic') {
      return { data: [{ released: true, message: 'Released' }], error: null };
    }
    return { data: null, error: { code: 'PGRST202', message: 'Unknown RPC' } };
  };

  const restore = installMock(mock);
  try {
    const teamAssign = await invokeApp(
      'POST',
      '/api/issues/55550000-0000-4000-8000-000000000001/proceed-verification',
      'token-off1',
      {
        team_id: '44440000-0000-4000-8000-000000000001',
        team_leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        reason: 'Atomic RPC dispatch verification',
      }
    );
    assert.equal(teamAssign.status, 201);
    assert.equal(teamAssign.body.data.request.request_code, 'INS-RPC-1');

    const teamRow = mock.db.maintenance_teams.find((t) => t.id === '44440000-0000-4000-8000-000000000001');
    // RPC path must NOT double-increment in JS when RPC already owns transaction
    assert.equal(teamRow.active_jobs_count, 0);

    const engAssign = await invokeApp(
      'POST',
      '/api/issues/55550000-0000-4000-8000-000000000003/request-additional-info',
      'token-off1',
      {
        engineer_id: 'eeee0000-0000-4000-8000-000000000001',
        requested_info_details: 'Measure utility vault clearance and kerb slope.',
      }
    );
    assert.equal(engAssign.status, 201);
    assert.equal(engAssign.body.data.request.request_code, 'INS-RPC-2');

    // Concurrent RPC denial returns 409
    rejectTeamAtomic = true;
    const denied = await invokeApp(
      'POST',
      '/api/issues/55550000-0000-4000-8000-000000000002/proceed-verification',
      'token-off1',
      {
        team_id: '44440000-0000-4000-8000-000000000001',
        team_leader_id: 'bbbb0000-0000-4000-8000-000000000001',
        reason: 'Should fail cleanly with 409 when RPC reports capacity reached',
      }
    );
    assert.equal(denied.status, 409);

    // Inspection review triggers release_staff_assignment_capacity_atomic
    mock.db.inspections.push({
      id: '88880000-0000-4000-8000-000000000099',
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      verification_request_id: '99990000-0000-4000-8000-000000000102',
      inspector_id: 'eeee0000-0000-4000-8000-000000000001',
      verification_result: 'verified',
      government_review_status: 'pending',
    });
    const revRes = await invokeApp(
      'PATCH',
      '/api/inspections/88880000-0000-4000-8000-000000000099/review',
      'token-off1',
      { action: 'approve', notes: 'Complete inspection measurements accepted.' }
    );
    assert.equal(revRes.status, 200);

    const calledFns = rpcCalls.map((c) => c.fnName);
    assert.ok(calledFns.includes('assign_team_leader_verification_atomic'));
    assert.ok(calledFns.includes('assign_field_engineer_info_atomic'));
    assert.ok(calledFns.includes('release_staff_assignment_capacity_atomic'));
  } finally {
    restore();
  }
});

test('City-level Mangalore fallback allows ward Field Engineers while specific ward mismatch blocks them', () => {
  const mock = createStaffAssignmentMockDb();

  // Issue with generic city-only locality ("Mangalore") and null jurisdiction_id/ward
  const cityFallbackIssue = {
    id: '55550000-0000-4000-8000-000000000090',
    department_id: '11111111-1111-4111-8111-111111111101',
    jurisdiction_id: null,
    ward: null,
    locality: 'Mangalore',
    category: mock.db.issue_categories[0],
  };

  const cityRes = evaluateFieldEngineerCandidates({
    issue: cityFallbackIssue,
    profiles: mock.db.profiles,
    verificationRequests: mock.db.field_verification_requests,
    departments: mock.db.departments,
  });
  assert.ok(
    cityRes.eligible.some((e) => e.engineer_id === 'eeee0000-0000-4000-8000-000000000001'),
    'Ward-assigned engineer in Mangalore should be eligible when issue only specifies city-level Mangalore'
  );

  // Issue with specific mismatched ward ("Surathkal")
  const surathkalIssue = {
    id: '55550000-0000-4000-8000-000000000091',
    department_id: '11111111-1111-4111-8111-111111111101',
    jurisdiction_id: null,
    ward: 'Surathkal',
    locality: 'Surathkal',
    category: mock.db.issue_categories[0],
  };

  const wardRes = evaluateFieldEngineerCandidates({
    issue: surathkalIssue,
    profiles: mock.db.profiles,
    verificationRequests: mock.db.field_verification_requests,
    departments: mock.db.departments,
  });
  assert.equal(wardRes.eligible.length, 0);
  const engCheck = wardRes.ineligible.find((e) => e.engineer_id === 'eeee0000-0000-4000-8000-000000000001');
  assert.ok(engCheck.failure_reasons.some((r) => r.includes('Jurisdiction mismatch')));
});

test('Workflow B end-to-end: Officer assigns engineer -> Engineer accepts, starts, submits findings -> Officer approves', async () => {
  const mock = createStaffAssignmentMockDb();
  const restore = installMock(mock);
  try {
    // 1. Officer assigns eligible Field Engineer with reason, instructions, and deadline
    const assignRes = await invokeApp(
      'POST',
      '/api/issues/55550000-0000-4000-8000-000000000003/request-additional-info',
      'token-off1',
      {
        engineer_id: 'eeee0000-0000-4000-8000-000000000001',
        requested_info_details: 'Measure crater depth and check underground utility cable exposure',
        instructions: 'Capture scale photo along kerb and verify waterlogging around storm grate.',
        deadline: '2026-12-31',
      }
    );
    assert.equal(assignRes.status, 201);
    const createdReq = assignRes.body.data.request;
    assert.equal(createdReq.engineer_id, 'eeee0000-0000-4000-8000-000000000001');
    assert.equal(createdReq.assignment_kind, 'additional_info');
    assert.equal(
      createdReq.instructions,
      'Capture scale photo along kerb and verify waterlogging around storm grate.'
    );

    // Engineer notification created with request deep link
    const engNotif = mock.db.notifications.find(
      (n) => n.user_id === 'eeee0000-0000-4000-8000-000000000001' && n.metadata?.assignment_id === createdReq.id
    );
    assert.ok(engNotif, 'Assigned engineer must receive notification');
    assert.equal(engNotif.metadata.action_url, `/engineer?request=${createdReq.id}`);

    // 2. Engineer fetches Pending Verification Requests via GET /api/inspections/requests
    const listRes = await invokeApp('GET', '/api/inspections/requests', 'token-eng');
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.requests.some((r) => r.id === createdReq.id));

    // 3. Engineer accepts the request
    const acceptRes = await invokeApp(
      'PATCH',
      `/api/inspections/requests/${createdReq.id}/status`,
      'token-eng',
      { status: 'accepted' }
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.data.request.status, 'accepted');

    // 4. Engineer starts inspection
    const startRes = await invokeApp('POST', `/api/inspections/requests/${createdReq.id}/start`, 'token-eng');
    assert.equal(startRes.status, 200);
    assert.equal(startRes.body.data.request.status, 'in_progress');

    // 5. Engineer submits technical findings
    const submitRes = await invokeApp('POST', '/api/inspections', 'token-eng', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      verification_request_id: createdReq.id,
      inspection_type: 'engineering',
      physical_observations: 'Measured 18cm base depression exposing storm drain shoulder; no telecom cable damage.',
      recommended_method: 'Sub-base compaction + hot-mix overlay patch',
      estimated_repair_cost: 28000,
      estimated_duration_hours: 6,
      verification_result: 'verified',
      inspection_outcome: 'issue_confirmed',
    });
    assert.equal(submitRes.status, 201);
    const inspection = submitRes.body.data.inspection;
    assert.equal(inspection.verification_request_id, createdReq.id);

    const reqAfterSubmit = mock.db.field_verification_requests.find((r) => r.id === createdReq.id);
    assert.equal(reqAfterSubmit.status, 'report_submitted');

    const issueAfterSubmit = mock.db.master_issues.find((i) => i.id === '55550000-0000-4000-8000-000000000003');
    assert.equal(issueAfterSubmit.status, 'inspection_submitted');

    // Government officials notified with direct issue deep link
    const govNotif = mock.db.notifications.find(
      (n) =>
        ['aaaa0000-0000-4000-8000-000000000001', 'aaaa0000-0000-4000-8000-000000000002'].includes(n.user_id) &&
        n.metadata?.inspection_id === inspection.id
    );
    assert.ok(govNotif, 'Government official must receive findings submitted notification');
    assert.equal(govNotif.metadata.action_url, '/gov/issues?issue=55550000-0000-4000-8000-000000000003');

    // 6. Officer reviews and approves findings -> unlocks verified issue status
    const reviewRes = await invokeApp(
      'PATCH',
      `/api/inspections/${inspection.id}/review`,
      'token-off1',
      { action: 'approve', reason: 'Verified findings complete and accurate.' }
    );
    assert.equal(reviewRes.status, 200);

    const issueFinal = mock.db.master_issues.find((i) => i.id === '55550000-0000-4000-8000-000000000003');
    assert.equal(issueFinal.status, 'verified');
    assert.equal(issueFinal.verification_status, 'field_verified');
  } finally {
    restore();
  }
});

test('Unmigrated field_verification_requests (PGRST205) degrades cleanly to persisted audit_logs + notifications workflow end-to-end', async () => {
  const mock = createStaffAssignmentMockDb();
  const origFrom = mock.from;
  mock.from = (table) => {
    if (table === 'field_verification_requests') {
      const failErr = {
        code: 'PGRST205',
        message: "Could not find the table 'public.field_verification_requests' in the schema cache",
      };
      const failChain = {
        select() { return failChain; },
        insert() { return failChain; },
        update() { return failChain; },
        eq() { return failChain; },
        in() { return failChain; },
        order() { return failChain; },
        single: async () => ({ data: null, error: failErr }),
        maybeSingle: async () => ({ data: null, error: failErr }),
        then(resolve) { return Promise.resolve({ data: null, error: failErr }).then(resolve); },
      };
      return failChain;
    }
    return origFrom(table);
  };

  const restore = installMock(mock);
  try {
    // 1. Officer sends verification request via POST /api/inspections/requests -> 201 via audit_logs fallback
    const assignRes = await invokeApp('POST', '/api/inspections/requests', 'token-off1', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      engineer_id: 'eeee0000-0000-4000-8000-000000000001',
      reason: 'Verify storm drain shoulder clearance',
      instructions: 'Take kerb ruler photo',
    });
    assert.equal(assignRes.status, 201);
    const reqId = assignRes.body.data.request.id;
    assert.equal(assignRes.body.data.request.storage_mode, 'audit_ledger_fallback');

    // Duplicate check still prevents overwriting unless authorized
    const dupBlocked = await invokeApp('POST', '/api/inspections/requests', 'token-off1', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      engineer_id: 'eeee0000-0000-4000-8000-000000000001',
      reason: 'Duplicate attempt',
    });
    assert.equal(dupBlocked.status, 409);

    // 2. Engineer sees task in GET /api/inspections/requests
    const engList = await invokeApp('GET', '/api/inspections/requests', 'token-eng');
    assert.equal(engList.status, 200);
    assert.equal(engList.body.data.storage_mode, 'audit_ledger_fallback');
    assert.ok(engList.body.data.requests.some((r) => r.id === reqId));

    // 3. Engineer accepts & starts task cleanly
    const accRes = await invokeApp('PATCH', `/api/inspections/requests/${reqId}/status`, 'token-eng', {
      status: 'accepted',
    });
    assert.equal(accRes.status, 200);
    assert.equal(accRes.body.data.request.status, 'accepted');

    const startRes = await invokeApp('POST', `/api/inspections/requests/${reqId}/start`, 'token-eng');
    assert.equal(startRes.status, 200);
    assert.equal(startRes.body.data.request.status, 'in_progress');

    // 4. Issue detail exposes reconstructed request on Government view
    const detailRes = await invokeApp('GET', '/api/issues/55550000-0000-4000-8000-000000000003', 'token-off1');
    assert.equal(detailRes.status, 200);
    assert.ok(detailRes.body.data.verification_requests.some((r) => r.id === reqId && r.status === 'in_progress'));

    // 5. Engineer submits inspection & Gov Officer approves it
    const inspRes = await invokeApp('POST', '/api/inspections', 'token-eng', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      verification_request_id: reqId,
      inspection_type: 'field',
      physical_observations: 'Measured 15cm edge drop with sound storm drain wall.',
      verification_result: 'verified',
      inspection_outcome: 'issue_confirmed',
    });
    assert.equal(inspRes.status, 201);

    const revRes = await invokeApp(
      'PATCH',
      `/api/inspections/${inspRes.body.data.inspection.id}/review`,
      'token-off1',
      { action: 'approve', reason: 'Verified on site.' }
    );
    assert.equal(revRes.status, 200);

    const engListAfter = await invokeApp('GET', '/api/inspections/requests', 'token-eng');
    const finalReq = engListAfter.body.data.requests.find((r) => r.id === reqId);
    assert.equal(finalReq.status, 'approved');
  } finally {
    restore();
  }
});

test('POST /api/inspections/requests enforces Field Engineer capacity/department eligibility and creates request + notification', async () => {
  const mock = createStaffAssignmentMockDb();
  // Create an engineer from wrong department
  mock.db.profiles.push({
    id: 'eeee0000-0000-4000-8000-000000000099',
    email: 'eng.drain@kudla.gov',
    full_name: 'Eng. Drainage WrongDept',
    role: 'engineer',
    department_id: '11111111-1111-4111-8111-111111111102',
    assigned_jurisdiction: 'Hampankatta Ward',
    availability_status: 'available',
    account_status: 'active',
  });

  const restore = installMock(mock);
  try {
    // Wrong department engineer must be blocked with 400
    const blockedWrongDept = await invokeApp('POST', '/api/inspections/requests', 'token-off1', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      engineer_id: 'eeee0000-0000-4000-8000-000000000099',
      reason: 'Should fail department check',
    });
    assert.equal(blockedWrongDept.status, 400);
    assert.ok(blockedWrongDept.body.message.includes('Department mismatch'));

    // At-capacity engineer must be blocked with 409
    const blockedCap = await invokeApp('POST', '/api/inspections/requests', 'token-off1', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      engineer_id: 'eeee0000-0000-4000-8000-000000000002',
      reason: 'Should fail capacity check',
    });
    assert.equal(blockedCap.status, 409);
    assert.ok(blockedCap.body.message.includes('capacity'));

    // Eligible engineer succeeds, notifies, and reserves capacity
    const okRes = await invokeApp('POST', '/api/inspections/requests', 'token-off1', {
      master_issue_id: '55550000-0000-4000-8000-000000000003',
      engineer_id: 'eeee0000-0000-4000-8000-000000000001',
      reason: 'On-site inspection of crater dimensions and drainage run-off',
      instructions: 'Measure depth at center and shoulder',
    });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.body.data.request.engineer_id, 'eeee0000-0000-4000-8000-000000000001');
    const notif = mock.db.notifications.find(
      (n) => n.user_id === 'eeee0000-0000-4000-8000-000000000001' && n.metadata?.assignment_id === okRes.body.data.request.id
    );
    assert.ok(notif);
    assert.equal(notif.metadata.action_url, `/engineer?request=${okRes.body.data.request.id}`);
  } finally {
    restore();
  }
});

test('Authoritative department synchronization: /api/auth/me and /api/admin/engineers reflect PATCH /api/admin/engineers/:id/department identically', async () => {
  const mock = createStaffAssignmentMockDb();
  mock.db.profiles.push({
    id: 'eeee0000-0000-4000-8000-000000000055',
    email: 'eng.sync@kudla.gov',
    full_name: 'Eng. Sync Verify',
    role: 'engineer',
    department_id: null,
    locality: 'Bejai',
    account_status: 'active',
  });
  mock.db.field_engineer_applications.push({
    id: 'fea-sync-1',
    user_id: 'eeee0000-0000-4000-8000-000000000055',
    application_code: 'FEA-5500',
    qualification: 'B.E. Civil',
    specialization: 'Civil',
    service_area: 'Bejai',
    status: 'APPROVED',
  });

  // Wire token for eng.sync and gov admin (token-off2 has role government_admin)
  const origGetUser = mock.auth.getUser;
  mock.auth.getUser = async (token) => {
    if (token === 'token-eng-sync') {
      return { data: { user: { id: 'eeee0000-0000-4000-8000-000000000055', email: 'eng.sync@kudla.gov' } }, error: null };
    }
    return origGetUser(token);
  };

  const restore = installMock(mock);
  try {
    // Initially Unassigned on BOTH /api/auth/me (Field Engineer view) and /api/admin/engineers (Gov Dashboard)
    const meBefore = await invokeApp('GET', '/api/auth/me', 'token-eng-sync');
    assert.equal(meBefore.status, 200);
    assert.equal(meBefore.body.data.profile.department_id, null);
    assert.equal(meBefore.body.data.profile.department, null);

    const govBefore = await invokeApp('GET', '/api/admin/engineers', 'token-off2');
    assert.equal(govBefore.status, 200);
    const govEngBefore = govBefore.body.data.engineers.find((e) => e.id === 'eeee0000-0000-4000-8000-000000000055');
    assert.equal(govEngBefore.department ?? null, null);
    assert.equal(govEngBefore.specialization, 'Civil');

    // Government Admin assigns Roads & Public Works (DEPT-ROADS)
    const updRes = await invokeApp(
      'PATCH',
      '/api/admin/engineers/eeee0000-0000-4000-8000-000000000055/department',
      'token-off2',
      { department_id: '11111111-1111-4111-8111-111111111101', assigned_jurisdiction: 'Bejai Ward' }
    );
    assert.equal(updRes.status, 200);
    assert.equal(updRes.body.data.engineer.department.name, 'Roads & Public Works');

    // Both views now read identical authoritative department from Supabase
    const meAfter = await invokeApp('GET', '/api/auth/me', 'token-eng-sync');
    assert.equal(meAfter.body.data.profile.department.name, 'Roads & Public Works');

    const govAfter = await invokeApp('GET', '/api/admin/engineers', 'token-off2');
    const govEngAfter = govAfter.body.data.engineers.find((e) => e.id === 'eeee0000-0000-4000-8000-000000000055');
    assert.equal(govEngAfter.department.name, 'Roads & Public Works');
    assert.equal(govEngAfter.assigned_jurisdiction, 'Bejai Ward');
  } finally {
    restore();
  }
});
