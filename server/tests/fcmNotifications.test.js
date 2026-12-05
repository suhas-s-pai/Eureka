import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable, Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import { supabaseAdmin } from '../src/config/supabase.js';
import app from '../src/app.js';
import { followedLocationSchema } from '../src/validators/schemas.js';
import {
  setMessagingClientForTests,
  sendPushForNotification,
} from '../src/services/fcmService.js';
import {
  createAndDispatchNotification,
  notifyFollowedLocationCitizens,
} from '../src/services/notificationService.js';

function createFcmMockDb() {
  let seq = 3000;
  const nextId = () => {
    seq += 1;
    return `00000000-0000-4000-9500-${String(seq).padStart(12, '0')}`;
  };

  const db = {
    profiles: [
      {
        id: 'aaaa0000-0000-4000-8000-000000000001',
        email: 'citizen.a@kudla.in',
        full_name: 'Citizen A',
        role: 'citizen',
        account_status: 'active',
        notification_prefs: { new_issues: true, verification: true, repair_scheduled: true, repair_completed: true },
      },
      {
        id: 'aaaa0000-0000-4000-8000-000000000002',
        email: 'citizen.b@kudla.in',
        full_name: 'Citizen B',
        role: 'citizen',
        account_status: 'active',
        notification_prefs: { new_issues: true, verification: true, repair_scheduled: true, repair_completed: true },
      },
      {
        id: 'aaaa0000-0000-4000-8000-000000000003',
        email: 'citizen.muted@kudla.in',
        full_name: 'Citizen Muted',
        role: 'citizen',
        account_status: 'active',
        notification_prefs: { new_issues: false, verification: true },
      },
    ],
    device_tokens: [],
    notifications: [],
    fcm_delivery_logs: [],
    followed_locations: [
      {
        id: 'fl-near',
        user_id: 'aaaa0000-0000-4000-8000-000000000001',
        label: 'Bejai Home',
        locality: 'Bejai',
        latitude: 12.8905,
        longitude: 74.8435,
        radius_meters: 1000,
        notify_new_issues: true,
      },
      {
        id: 'fl-far-clamped',
        user_id: 'aaaa0000-0000-4000-8000-000000000002',
        label: 'Kadri Office',
        locality: 'Kadri',
        latitude: 12.8698,
        longitude: 74.856,
        radius_meters: 4000, // Even if stale row has > 1000, service strictly clamps to 1000 m
        notify_new_issues: true,
      },
      {
        id: 'fl-muted',
        user_id: 'aaaa0000-0000-4000-8000-000000000003',
        label: 'Muted Home',
        locality: 'Bejai',
        latitude: 12.8906,
        longitude: 74.8436,
        radius_meters: 1000,
        notify_new_issues: true,
      },
    ],
  };

  function makeBuilder(table) {
    const state = { filters: [], op: 'select', payload: null, singleMode: null, onConflict: null };

    const exec = async () => {
      const rows = db[table] || [];
      const matches = (r) =>
        state.filters.every((f) => {
          if (f.type === 'eq') return r[f.col] === f.val;
          if (f.type === 'in') return f.vals.includes(r[f.col]);
          return true;
        });

      if (state.op === 'upsert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const resultRows = [];
        for (const item of items) {
          const idx = state.onConflict
            ? rows.findIndex((r) => r[state.onConflict] === item[state.onConflict])
            : -1;
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...item, updated_at: new Date().toISOString() };
            resultRows.push({ ...rows[idx] });
          } else {
            const row = { id: item.id || nextId(), created_at: new Date().toISOString(), ...item };
            rows.push(row);
            resultRows.push({ ...row });
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: resultRows[0] || null, error: null };
        }
        return { data: resultRows, error: null };
      }

      if (state.op === 'insert') {
        const items = Array.isArray(state.payload) ? state.payload : [state.payload];
        const inserted = items.map((item) => {
          const row = { id: item.id || nextId(), created_at: new Date().toISOString(), ...item };
          rows.push(row);
          return { ...row };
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
            updated.push({ ...rows[i] });
          }
        }
        if (state.singleMode === 'single' || state.singleMode === 'maybeSingle') {
          return { data: updated[0] || null, error: null };
        }
        return { data: updated, error: null };
      }

      const found = rows.filter(matches).map((r) => ({ ...r }));
      if (state.singleMode === 'single') {
        return found[0] ? { data: found[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'Not found' } };
      }
      if (state.singleMode === 'maybeSingle') return { data: found[0] || null, error: null };
      return { data: found, error: null };
    };

    const builder = {
      select() { return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
      upsert(payload, opts = {}) { state.op = 'upsert'; state.payload = payload; state.onConflict = opts.onConflict || null; return builder; },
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
    auth: {
      getUser: async (token) => {
        if (token === 'token-a') {
          return { data: { user: { id: 'aaaa0000-0000-4000-8000-000000000001', email: 'citizen.a@kudla.in' } }, error: null };
        }
        if (token === 'token-b') {
          return { data: { user: { id: 'aaaa0000-0000-4000-8000-000000000002', email: 'citizen.b@kudla.in' } }, error: null };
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
      resolve({ status: res.statusCode, body: parsed });
      res.emit('finish');
    };
    app.handle(req, res, reject);
  });
}

function installMock(mock) {
  const orig = { from: supabaseAdmin.from, auth: supabaseAdmin.auth };
  supabaseAdmin.from = mock.from;
  supabaseAdmin.auth = mock.auth;
  return () => {
    supabaseAdmin.from = orig.from;
    supabaseAdmin.auth = orig.auth;
  };
}

test('FCM Device Token APIs enforce ownership, multi-device registration, account switch reassignment, refresh, and logout deactivation', async () => {
  const mock = createFcmMockDb();
  const restore = installMock(mock);
  try {
    const devA1 = await invokeApp('POST', '/api/notifications/device-token', 'token-a', {
      fcm_token: 'fcm_token_citizen_a_device_1_valid_9999',
      platform: 'android',
      app_package_id: 'kudla.eureka.com',
      device_id: 'android-dev-1',
    });
    assert.equal(devA1.status, 201);
    assert.equal(devA1.body.data.device.user_id, 'aaaa0000-0000-4000-8000-000000000001');

    // Second device for Citizen A
    const devA2 = await invokeApp('POST', '/api/notifications/device-token', 'token-a', {
      fcm_token: 'fcm_token_citizen_a_device_2_valid_8888',
      platform: 'android',
      device_id: 'android-dev-2',
    });
    assert.equal(devA2.status, 201);
    assert.equal(mock.db.device_tokens.filter((t) => t.user_id === 'aaaa0000-0000-4000-8000-000000000001' && t.is_active).length, 2);

    // Citizen B cannot unregister Citizen A's token
    const crossUnreg = await invokeApp('POST', '/api/notifications/device-token/unregister', 'token-b', {
      fcm_token: 'fcm_token_citizen_a_device_1_valid_9999',
    });
    assert.equal(crossUnreg.status, 200);
    assert.equal(crossUnreg.body.data.deactivated_count, 0);
    assert.equal(mock.db.device_tokens[0].is_active, true);

    // Account switch on device 1: Citizen B logs in with same installation FCM token -> reassigned to Citizen B
    const switchRes = await invokeApp('POST', '/api/notifications/device-token', 'token-b', {
      fcm_token: 'fcm_token_citizen_a_device_1_valid_9999',
      platform: 'android',
      device_id: 'android-dev-1',
    });
    assert.equal(switchRes.status, 201);
    assert.equal(switchRes.body.data.device.user_id, 'aaaa0000-0000-4000-8000-000000000002');
    assert.equal(mock.db.device_tokens.filter((t) => t.user_id === 'aaaa0000-0000-4000-8000-000000000001' && t.is_active).length, 1);

    // Token refresh on Citizen A's second device
    const refreshRes = await invokeApp('PATCH', '/api/notifications/device-token/refresh', 'token-a', {
      old_token: 'fcm_token_citizen_a_device_2_valid_8888',
      new_token: 'fcm_token_citizen_a_device_2_refreshed_7777',
      platform: 'android',
    });
    assert.equal(refreshRes.status, 200);
    const oldRow = mock.db.device_tokens.find((t) => t.fcm_token === 'fcm_token_citizen_a_device_2_valid_8888');
    const newRow = mock.db.device_tokens.find((t) => t.fcm_token === 'fcm_token_citizen_a_device_2_refreshed_7777');
    assert.equal(oldRow.is_active, false);
    assert.equal(newRow.is_active, true);

    // Citizen A logout unregisters own active token cleanly
    const logoutRes = await invokeApp('POST', '/api/notifications/device-token/unregister', 'token-a', {
      fcm_token: 'fcm_token_citizen_a_device_2_refreshed_7777',
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.data.deactivated_count, 1);
    const afterLogoutRow = mock.db.device_tokens.find(
      (t) => t.fcm_token === 'fcm_token_citizen_a_device_2_refreshed_7777'
    );
    assert.equal(afterLogoutRow.is_active, false);
  } finally {
    restore();
  }
});

test('FCM delivery service sends multi-device push to intended recipient only, handles partial invalid token deactivation, deduplicates, and preserves Supabase notification on failure', async () => {
  const mock = createFcmMockDb();
  mock.db.device_tokens.push(
    {
      id: 'dt-a1',
      user_id: 'aaaa0000-0000-4000-8000-000000000001',
      fcm_token: 'valid_token_a_1_00000000000000000000',
      platform: 'android',
      is_active: true,
    },
    {
      id: 'dt-a2',
      user_id: 'aaaa0000-0000-4000-8000-000000000001',
      fcm_token: 'expired_token_a_2_000000000000000000',
      platform: 'android',
      is_active: true,
    },
    {
      id: 'dt-b1',
      user_id: 'aaaa0000-0000-4000-8000-000000000002',
      fcm_token: 'valid_token_b_1_00000000000000000000',
      platform: 'android',
      is_active: true,
    }
  );

  const sentBatches = [];
  setMessagingClientForTests({
    sendEachForMulticast: async (payload) => {
      sentBatches.push(payload);
      return {
        responses: payload.tokens.map((tok) =>
          tok.includes('expired_token')
            ? { success: false, error: { code: 'messaging/registration-token-not-registered', message: 'Unregistered' } }
            : { success: true, messageId: 'projects/eureka-346ff/messages/msg-1' }
        ),
      };
    },
  });

  try {
    const { notification, push } = await createAndDispatchNotification(mock, {
      user_id: 'aaaa0000-0000-4000-8000-000000000001',
      title: 'Complaint KD-1005 Verified',
      message: 'Your pothole report has been verified.',
      type: 'verification',
      related_issue_id: '55555555-5555-4555-8555-555555555501',
      metadata: { action_url: '/citizen/my-reports' },
    });

    // Only one Supabase notification created for Citizen A
    assert.ok(notification.id);
    assert.equal(mock.db.notifications.length, 1);

    // Citizen B's token was never targeted
    assert.equal(sentBatches.length, 1);
    assert.deepEqual(sentBatches[0].tokens, [
      'valid_token_a_1_00000000000000000000',
      'expired_token_a_2_000000000000000000',
    ]);
    assert.equal(sentBatches[0].android.notification.channelId, 'kudla_verification');
    assert.equal(push.sent, 1);
    assert.equal(push.deactivated, 1);

    // Invalid token deactivated in DB
    const expiredRow = mock.db.device_tokens.find((t) => t.id === 'dt-a2');
    assert.equal(expiredRow.is_active, false);
    assert.equal(expiredRow.deactivated_reason, 'messaging/registration-token-not-registered');

    // Repeating push for the same notification_id skips dt-a1 (already dispatched) and dt-a2 (inactive)
    const secondRun = await sendPushForNotification(notification, mock);
    assert.equal(secondRun.sent, 0);
    assert.equal(sentBatches.length, 1);

    // Even if FCM client throws completely, Supabase notification persists cleanly
    setMessagingClientForTests({
      sendEachForMulticast: async () => {
        throw new Error('Transient FCM outage');
      },
    });
    const { notification: n2, push: push2 } = await createAndDispatchNotification(mock, {
      user_id: 'aaaa0000-0000-4000-8000-000000000002',
      title: 'Issue Resolved',
      message: 'Repair approved.',
      type: 'reward',
    });
    assert.ok(n2.id);
    assert.equal(mock.db.notifications.length, 2);
    assert.equal(push2.failed, 1);
  } finally {
    setMessagingClientForTests(null);
  }
});

test('Followed-location civic alerts enforce <= 1000m radius, preferences, and deduplication without global broadcast', async () => {
  const mock = createFcmMockDb();
  assert.throws(() =>
    followedLocationSchema.parse({
      label: 'Too Wide',
      locality: 'Bejai',
      latitude: 12.8872,
      longitude: 74.8415,
      radius_meters: 1500,
    })
  );

  mock.db.device_tokens.push({
    id: 'dt-a',
    user_id: 'aaaa0000-0000-4000-8000-000000000001',
    fcm_token: 'valid_token_a_followed_loc_00000000',
    platform: 'android',
    is_active: true,
  });

  let fcmCalls = 0;
  setMessagingClientForTests({
    sendEachForMulticast: async (payload) => {
      fcmCalls += payload.tokens.length;
      return { responses: payload.tokens.map(() => ({ success: true, messageId: 'm-near' })) };
    },
  });

  try {
    const masterIssue = {
      id: '99999999-0000-4000-8000-000000000001',
      issue_code: 'KD-8801',
      title: 'Broken stormwater cover at Bejai Junction',
      locality: 'Bejai',
      latitude: 12.8872,
      longitude: 74.8415,
    };

    const res1 = await notifyFollowedLocationCitizens({
      masterIssue,
      reporterId: 'reporter-other',
      categoryName: 'Drainage blockages',
      dbClient: mock,
    });

    // Only Citizen A (~420m) is notified; Citizen B (~2.4km despite radius=4000) & Citizen Muted (new_issues=false) excluded
    assert.equal(res1.notifiedCount, 1);
    assert.equal(mock.db.notifications.length, 1);
    assert.equal(mock.db.notifications[0].user_id, 'aaaa0000-0000-4000-8000-000000000001');
    assert.equal(fcmCalls, 1);

    // Repeating for same issue does not duplicate alert or push
    const res2 = await notifyFollowedLocationCitizens({
      masterIssue,
      reporterId: 'reporter-other',
      categoryName: 'Drainage blockages',
      dbClient: mock,
    });
    assert.equal(res2.notifiedCount, 0);
    assert.equal(mock.db.notifications.length, 1);
    assert.equal(fcmCalls, 1);
  } finally {
    setMessagingClientForTests(null);
  }
});
