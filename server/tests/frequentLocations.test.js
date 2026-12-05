import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';
import {
  followedLocationSchema,
  followedLocationUpdateSchema,
} from '../src/validators/schemas.js';
import { setMessagingClientForTests } from '../src/services/fcmService.js';
import {
  notifyFollowedLocationCitizens,
  notifyFollowedLocationRepairUpdate,
} from '../src/services/notificationService.js';

function createFrequentLocMockDb() {
  let seq = 6000;
  const nextId = () => {
    seq += 1;
    return `00000000-0000-4000-9700-${String(seq).padStart(12, '0')}`;
  };

  const db = {
    profiles: [
      {
        id: 'cit-1111-0000-4000-8000-000000000001',
        email: 'citizen1@kudla.in',
        full_name: 'Asha Shenoy',
        role: 'citizen',
        account_status: 'active',
        notification_prefs: { new_issues: true, repair_scheduled: true, repair_completed: true },
      },
      {
        id: 'cit-2222-0000-4000-8000-000000000002',
        email: 'citizen2@kudla.in',
        full_name: 'Rohan Kamath',
        role: 'citizen',
        account_status: 'active',
        notification_prefs: { new_issues: true, repair_scheduled: true, repair_completed: true },
      },
    ],
    followed_locations: [],
    master_issues: [
      {
        id: 'iss-1111-0000-4000-8000-000000000001',
        issue_code: 'KD-9101',
        title: 'Main pipe burst near Bejai Church Circle',
        locality: 'Bejai',
        latitude: 12.8875,
        longitude: 74.842,
        category_id: 'cat-water',
      },
      {
        id: 'iss-2222-0000-4000-8000-000000000002',
        issue_code: 'KD-9102',
        title: 'Distant pothole near Surathkal NITK',
        locality: 'Surathkal',
        latitude: 12.9912,
        longitude: 74.7938,
        category_id: 'cat-road',
      },
    ],
    issue_categories: [
      { id: 'cat-water', name: 'Water Pipeline Maintenance' },
      { id: 'cat-road', name: 'Roads and potholes' },
    ],
    reports: [],
    notifications: [],
    device_tokens: [],
    fcm_delivery_logs: [],
  };

  function enrichRow(table, row) {
    const copy = { ...row };
    if (table === 'master_issues') {
      copy.category = db.issue_categories.find((c) => c.id === row.category_id) || null;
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
          rows.push(row);
          return enrichRow(table, row);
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
            updated.push(enrichRow(table, rows[i]));
          }
        }
        if (state.singleMode === 'single' && !updated[0]) {
          return { data: null, error: { code: 'PGRST116', message: 'Not found' } };
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: updated[0] || null, error: null };
        }
        return { data: updated, error: null };
      }

      if (state.op === 'delete') {
        const deleted = [];
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (matches(rows[i])) {
            deleted.unshift({ ...rows[i] });
            rows.splice(i, 1);
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: deleted[0] || null, error: null };
        }
        return { data: deleted, error: null };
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
      delete() { state.op = 'delete'; return builder; },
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
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Fallback Haversine in mock' } }),
    auth: {
      getUser: async (token) => {
        if (token === 'token-c1') {
          return { data: { user: { id: 'cit-1111-0000-4000-8000-000000000001', email: 'citizen1@kudla.in' } }, error: null };
        }
        if (token === 'token-c2') {
          return { data: { user: { id: 'cit-2222-0000-4000-8000-000000000002', email: 'citizen2@kudla.in' } }, error: null };
        }
        return { data: { user: null }, error: { message: 'Invalid' } };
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

test('Followed Locations API enforces <= 1,000m radius, CRUD, batch onboarding, and strict owner authorization', () => {
  for (const badRadius of [0, -100, 1001, 1500, null]) {
    assert.throws(() =>
      followedLocationSchema.parse({
        label: 'Test Place',
        locality: 'Bejai',
        latitude: 12.8872,
        longitude: 74.8415,
        radius_meters: badRadius,
      })
    );
  }
  assert.throws(() => followedLocationUpdateSchema.parse({ radius_meters: 1200 }));
  assert.throws(() => followedLocationUpdateSchema.parse({}));
});

test('Multi-location onboarding batch save, edit, delete, and ownership isolation work end-to-end', async () => {
  const mock = createFrequentLocMockDb();
  const restore = installMock(mock);
  try {
    // Citizen 1 adds 3 different frequent locations via batch endpoint
    const batchRes = await invokeApp('POST', '/api/followed-locations/batch', 'token-c1', {
      locations: [
        {
          label: 'Home',
          locality: 'Bejai',
          address: 'Kapikad Main Road',
          latitude: 12.888,
          longitude: 74.8425,
          radius_meters: 800,
          notify_new_issues: true,
          notify_repairs: true,
        },
        {
          label: 'College',
          locality: 'Kadri',
          latitude: 12.8856,
          longitude: 74.856,
          radius_meters: 900,
          notify_new_issues: false,
          notify_repairs: true,
        },
        {
          label: 'Workplace',
          locality: 'Bejai KSRTC',
          latitude: 12.887,
          longitude: 74.8415,
          radius_meters: 1000,
          notify_new_issues: true,
          notify_repairs: true,
        },
      ],
    });
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.body.data.locations.length, 3);

    const homeLoc = batchRes.body.data.locations[0];
    const collegeLoc = batchRes.body.data.locations[1];

    // Citizen 2 cannot edit or delete Citizen 1's saved location (404 ownership scope)
    const crossEdit = await invokeApp('PATCH', `/api/followed-locations/${homeLoc.id}`, 'token-c2', {
      label: 'Hijacked',
    });
    assert.equal(crossEdit.status, 404);

    const crossDel = await invokeApp('DELETE', `/api/followed-locations/${homeLoc.id}`, 'token-c2');
    assert.equal(crossDel.status, 404);

    // Citizen 1 edits coordinates & preferences cleanly
    const patchRes = await invokeApp('PATCH', `/api/followed-locations/${collegeLoc.id}`, 'token-c1', {
      label: 'Engineering College',
      latitude: 12.8891,
      longitude: 74.8432,
      radius_meters: 650,
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.body.data.location.label, 'Engineering College');
    assert.equal(patchRes.body.data.location.radius_meters, 650);

    // Citizen 1 deletes one location
    const delRes = await invokeApp('DELETE', `/api/followed-locations/${homeLoc.id}`, 'token-c1');
    assert.equal(delRes.status, 200);

    const listRes = await invokeApp('GET', '/api/followed-locations', 'token-c1');
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.data.locations.length, 2);
  } finally {
    restore();
  }
});

test('Multi-location proximity engine consolidates overlapping locations, respects per-location new_issue vs repair toggles, handles multi-device FCM failure, and invokes PostGIS RPC when available', async () => {
  const mock = createFrequentLocMockDb();
  // Citizen 1 has 3 places:
  // - Home & Workplace both within 1000m of KD-9101 (both have notify_new_issues=true) -> expects SINGLE consolidated alert mentioning BOTH
  // - Gym near KD-9101 has notify_new_issues=false, notify_repairs=true -> skipped on new_issue unless another location matches, INCLUDED on repair_update!
  mock.db.followed_locations.push(
    {
      id: 'fl-home',
      user_id: 'cit-1111-0000-4000-8000-000000000001',
      label: 'Home',
      locality: 'Bejai',
      latitude: 12.888,
      longitude: 74.8424,
      radius_meters: 1000,
      notify_new_issues: true,
      notify_repairs: false,
    },
    {
      id: 'fl-work',
      user_id: 'cit-1111-0000-4000-8000-000000000001',
      label: 'Workplace',
      locality: 'Bejai KSRTC',
      latitude: 12.8869,
      longitude: 74.8414,
      radius_meters: 1000,
      notify_new_issues: true,
      notify_repairs: true,
    },
    {
      id: 'fl-c2-gym',
      user_id: 'cit-2222-0000-4000-8000-000000000002',
      label: 'Morning Gym',
      locality: 'Bejai Circle',
      latitude: 12.8878,
      longitude: 74.8422,
      radius_meters: 500,
      notify_new_issues: false,
      notify_repairs: true,
    }
  );

  // Two registered devices for Citizen 1, one for Citizen 2
  mock.db.device_tokens.push(
    { id: 'dt-1', user_id: 'cit-1111-0000-4000-8000-000000000001', fcm_token: 'tok_c1_phone_1_1234567890123456', platform: 'android', is_active: true },
    { id: 'dt-2', user_id: 'cit-1111-0000-4000-8000-000000000001', fcm_token: 'tok_c1_tablet_2_123456789012345', platform: 'web', is_active: true },
    { id: 'dt-3', user_id: 'cit-2222-0000-4000-8000-000000000002', fcm_token: 'tok_c2_phone_1_1234567890123456', platform: 'android', is_active: true }
  );

  const pushTargets = [];
  let forceFcmFailure = false;
  setMessagingClientForTests({
    sendEachForMulticast: async (payload) => {
      if (forceFcmFailure) throw new Error('FCM gateway unreachable');
      pushTargets.push(payload);
      return {
        responses: payload.tokens.map(() => ({ success: true, messageId: 'msg-ok' })),
      };
    },
  });

  try {
    // Scenario 1: New issue KD-9101 near Citizen 1's Home & Workplace AND Citizen 2's Morning Gym (which disabled new issues)
    const issueRes = await notifyFollowedLocationCitizens({
      masterIssue: mock.db.master_issues[0],
      categoryName: 'Water Pipeline Maintenance',
      reporterId: 'someone-else',
      dbClient: mock,
    });
    assert.equal(issueRes.notifiedCount, 1);
    assert.equal(mock.db.notifications.length, 1);

    const notif1 = mock.db.notifications[0];
    assert.equal(notif1.user_id, 'cit-1111-0000-4000-8000-000000000001');
    assert.equal(notif1.type, 'nearby_alert');
    assert.ok(notif1.message.includes('Home'));
    assert.ok(notif1.message.includes('Workplace'));
    assert.ok(notif1.metadata.action_url.includes('iss-1111-0000-4000-8000-000000000001'));
    assert.equal(notif1.metadata.matched_locations.length, 2);
    // Multi-device push sent to BOTH of Citizen 1's devices
    assert.equal(pushTargets[0].tokens.length, 2);

    // Scenario 2: Distant issue KD-9102 outside all saved radii -> 0 notifications
    const farRes = await notifyFollowedLocationCitizens({
      masterIssue: mock.db.master_issues[1],
      categoryName: 'Roads and potholes',
      reporterId: 'someone-else',
      dbClient: mock,
    });
    assert.equal(farRes.notifiedCount, 0);

    // Scenario 3: Repair update even while FCM completely fails -> Supabase notifications STILL stored for Citizen 1 (Workplace) AND Citizen 2 (Morning Gym, because notify_repairs=true!)
    forceFcmFailure = true;
    const repairRes = await notifyFollowedLocationRepairUpdate({
      masterIssueId: mock.db.master_issues[0].id,
      repairStatus: 'in_progress',
      workOrderCode: 'WO-7701',
      statusNote: 'Pipe excavation underway',
      dbClient: mock,
    });
    assert.equal(repairRes.notifiedCount, 2);
    assert.equal(mock.db.notifications.length, 3);
    const gymRepairNotif = mock.db.notifications.find((n) => n.user_id === 'cit-2222-0000-4000-8000-000000000002');
    assert.ok(gymRepairNotif);
    assert.equal(gymRepairNotif.type, 'repair');
    assert.ok(gymRepairNotif.message.includes('Morning Gym'));
    assert.ok(gymRepairNotif.message.includes('WO-7701'));

    // Duplicate repair event with same status does NOT double-notify
    const dupRepairRes = await notifyFollowedLocationRepairUpdate({
      masterIssueId: mock.db.master_issues[0].id,
      repairStatus: 'in_progress',
      workOrderCode: 'WO-7701',
      dbClient: mock,
    });
    assert.equal(dupRepairRes.notifiedCount, 0);

    // Scenario 4: PostGIS RPC path is invoked when installed
    let rpcInvoked = false;
    mock.rpc = async (fnName, params) => {
      if (fnName === 'find_followed_locations_within_radius') {
        rpcInvoked = true;
        return {
          data: [
            {
              id: 'fl-work',
              user_id: 'cit-1111-0000-4000-8000-000000000001',
              label: 'Workplace',
              locality: 'Bejai KSRTC',
              distance_meters: 112.4,
              notification_prefs: { repair_scheduled: true, repair_completed: true },
            },
          ],
          error: null,
        };
      }
      return { data: null, error: { code: 'PGRST202' } };
    };
    const postgisRes = await notifyFollowedLocationRepairUpdate({
      masterIssueId: mock.db.master_issues[0].id,
      repairStatus: 'resolved',
      workOrderCode: 'WO-7701',
      dbClient: mock,
    });
    assert.equal(rpcInvoked, true);
    assert.equal(postgisRes.usedPostGis, true);
    assert.equal(postgisRes.notifiedCount, 1);
  } finally {
    setMessagingClientForTests(null);
  }
});
