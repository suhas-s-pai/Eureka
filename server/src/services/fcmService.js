import crypto from 'node:crypto';
import fs from 'node:fs';
import admin from 'firebase-admin';
import { env } from '../config/env.js';
import { supabaseAdmin } from '../config/supabase.js';

const PERMANENT_TOKEN_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/mismatched-credential',
]);

let cachedMessaging = null;
let initAttempted = false;
let initError = null;
let testMessagingOverride = null;

export function setMessagingClientForTests(client) {
  testMessagingOverride = client || null;
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex').slice(0, 32);
}

export function getAndroidChannelId(type) {
  if (type === 'emergency') return 'kudla_emergency';
  if (['verification', 'community_verification_request', 'community_verified', 'government_forwarded'].includes(type)) {
    return 'kudla_verification';
  }
  if (['repair', 'reward'].includes(type)) return 'kudla_repairs';
  return 'kudla_alerts';
}

function resolveServiceAccount() {
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      if (parsed?.private_key) {
        parsed.private_key = String(parsed.private_key).replace(/\\n/g, '\n');
      }
      return parsed;
    } catch (err) {
      throw new Error(`Invalid FIREBASE_SERVICE_ACCOUNT_JSON format: ${err.message}`);
    }
  }

  if (env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    return {
      project_id: env.FIREBASE_PROJECT_ID || 'eureka-346ff',
      client_email: env.FIREBASE_CLIENT_EMAIL,
      private_key: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
    };
  }

  if (env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(env.GOOGLE_APPLICATION_CREDENTIALS)) {
    const raw = fs.readFileSync(env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8');
    return JSON.parse(raw);
  }

  return null;
}

export function getFirebaseMessagingStatus() {
  if (testMessagingOverride) {
    return { configured: true, project_id: env.FIREBASE_PROJECT_ID || 'eureka-346ff', mode: 'test-override' };
  }

  if (cachedMessaging) {
    return { configured: true, project_id: env.FIREBASE_PROJECT_ID || 'eureka-346ff', mode: 'firebase-admin' };
  }

  if (!initAttempted) {
    initAttempted = true;
    try {
      const serviceAccount = resolveServiceAccount();
      if (!serviceAccount) {
        initError = 'Missing Firebase Admin credentials (FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY).';
        return { configured: false, reason: initError, project_id: env.FIREBASE_PROJECT_ID || 'eureka-346ff' };
      }

      const expectedProject = env.FIREBASE_PROJECT_ID || 'eureka-346ff';
      if (serviceAccount.project_id && serviceAccount.project_id !== expectedProject) {
        console.warn(
          `[FCM] Service account project_id (${serviceAccount.project_id}) differs from FIREBASE_PROJECT_ID (${expectedProject}).`
        );
      }

      const existingApp = admin.apps.find((a) => a?.name === 'kudla-fcm');
      const appInstance =
        existingApp ||
        admin.initializeApp(
          {
            credential: admin.credential.cert(serviceAccount),
            projectId: serviceAccount.project_id || expectedProject,
          },
          'kudla-fcm'
        );

      cachedMessaging = appInstance.messaging();
      return { configured: true, project_id: serviceAccount.project_id || expectedProject, mode: 'firebase-admin' };
    } catch (err) {
      initError = err?.message || 'Failed to initialize Firebase Admin SDK';
      console.error('[FCM] Firebase Admin initialization failed:', initError);
      return { configured: false, reason: initError, project_id: env.FIREBASE_PROJECT_ID || 'eureka-346ff' };
    }
  }

  return {
    configured: Boolean(cachedMessaging),
    reason: initError,
    project_id: env.FIREBASE_PROJECT_ID || 'eureka-346ff',
  };
}

function getMessagingClient() {
  if (testMessagingOverride) return testMessagingOverride;
  const status = getFirebaseMessagingStatus();
  return status.configured ? cachedMessaging : null;
}

function isMissingFcmSchemaError(err) {
  return Boolean(err && ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(err.code));
}

/**
 * Sends a single persisted notification to all active registered devices of notification.user_id.
 * Never throws; failures are logged and recorded safely without rolling back Supabase notifications.
 */
export async function sendPushForNotification(notification, dbClient = supabaseAdmin) {
  const db = dbClient || supabaseAdmin;
  if (!db || !notification?.user_id) {
    return { sent: 0, failed: 0, skipped: 0, reason: 'missing_db_or_user' };
  }

  const notificationId = notification.id || null;
  const { data: tokenRows, error: tokenErr } = await db
    .from('device_tokens')
    .select('id, user_id, fcm_token, platform, app_package_id, is_active')
    .eq('user_id', notification.user_id)
    .eq('is_active', true);

  if (tokenErr) {
    if (isMissingFcmSchemaError(tokenErr)) {
      console.warn('[FCM] device_tokens table not yet initialized; skipping push delivery cleanly.');
      return { sent: 0, failed: 0, skipped: 0, reason: 'schema_uninitialized' };
    }
    console.warn('[FCM] Failed reading device_tokens:', tokenErr.message);
    return { sent: 0, failed: 0, skipped: 0, reason: 'token_query_failed' };
  }

  const activeTokens = (tokenRows || []).filter((t) => t.fcm_token && t.is_active !== false);
  if (activeTokens.length === 0) {
    return { sent: 0, failed: 0, skipped: 0, reason: 'no_active_devices' };
  }

  // Deduplicate push per persisted notification_id + device token hash
  let alreadySentHashes = new Set();
  if (notificationId) {
    const { data: sentLogs, error: logErr } = await db
      .from('fcm_delivery_logs')
      .select('fcm_token_hash')
      .eq('notification_id', notificationId)
      .eq('status', 'sent');

    if (!logErr && Array.isArray(sentLogs)) {
      alreadySentHashes = new Set(sentLogs.map((l) => l.fcm_token_hash));
    }
  }

  const targetDevices = activeTokens.filter((d) => !alreadySentHashes.has(hashToken(d.fcm_token)));
  if (targetDevices.length === 0) {
    return { sent: 0, failed: 0, skipped: activeTokens.length, reason: 'already_dispatched' };
  }

  const messaging = getMessagingClient();
  if (!messaging) {
    const status = getFirebaseMessagingStatus();
    console.warn('[FCM] Push skipped (Firebase Admin not configured):', status.reason || 'missing credentials');
    await Promise.allSettled(
      targetDevices.map((d) =>
        db.from('fcm_delivery_logs').insert({
          notification_id: notificationId,
          user_id: notification.user_id,
          device_token_id: d.id,
          fcm_token_hash: hashToken(d.fcm_token),
          status: 'skipped_unconfigured',
          error_message: status.reason || 'Firebase Admin SDK not configured',
        })
      )
    );
    return { sent: 0, failed: 0, skipped: targetDevices.length, reason: 'fcm_not_configured' };
  }

  const actionUrl =
    notification.metadata?.action_url ||
    (notification.related_issue_id ? `/citizen/my-reports` : '/citizen');

  const multicastPayload = {
    notification: {
      title: String(notification.title || 'Kudla Nirmaan Alert'),
      body: String(notification.message || ''),
    },
    data: {
      notification_id: notificationId ? String(notificationId) : '',
      type: String(notification.type || 'info'),
      related_issue_id: notification.related_issue_id ? String(notification.related_issue_id) : '',
      related_report_id: notification.related_report_id ? String(notification.related_report_id) : '',
      action_url: String(actionUrl),
      title: String(notification.title || 'Kudla Nirmaan Alert'),
      body: String(notification.message || ''),
    },
    android: {
      priority: notification.type === 'emergency' ? 'high' : 'normal',
      ttl: 86400 * 1000,
      notification: {
        channelId: getAndroidChannelId(notification.type),
        sound: 'default',
        tag: notificationId
          ? `kudla-${notificationId}`
          : notification.related_issue_id
          ? `issue-${notification.related_issue_id}-${notification.type || 'info'}`
          : undefined,
      },
    },
    tokens: targetDevices.map((d) => d.fcm_token),
  };

  let batchResult;
  try {
    batchResult = await messaging.sendEachForMulticast(multicastPayload);
  } catch (err) {
    console.error('[FCM] sendEachForMulticast error:', err?.message || err);
    await Promise.allSettled(
      targetDevices.map((d) =>
        db.from('fcm_delivery_logs').insert({
          notification_id: notificationId,
          user_id: notification.user_id,
          device_token_id: d.id,
          fcm_token_hash: hashToken(d.fcm_token),
          status: 'failed',
          error_code: err?.code || 'messaging/send-failed',
          error_message: err?.message || 'Multicast send error',
        })
      )
    );
    return { sent: 0, failed: targetDevices.length, skipped: 0, reason: 'send_exception' };
  }

  let sent = 0;
  let failed = 0;
  let deactivated = 0;
  const now = new Date().toISOString();

  const responses = batchResult?.responses || [];
  for (let i = 0; i < targetDevices.length; i += 1) {
    const device = targetDevices[i];
    const resp = responses[i] || { success: false, error: { code: 'unknown', message: 'Missing response' } };
    const tokenHash = hashToken(device.fcm_token);

    if (resp.success) {
      sent += 1;
      await db.from('fcm_delivery_logs').insert({
        notification_id: notificationId,
        user_id: notification.user_id,
        device_token_id: device.id,
        fcm_token_hash: tokenHash,
        status: 'sent',
        fcm_message_id: resp.messageId || null,
      });
    } else {
      failed += 1;
      const errCode = resp.error?.code || 'unknown';
      const isPermanentInvalid = PERMANENT_TOKEN_ERRORS.has(errCode);

      if (isPermanentInvalid) {
        deactivated += 1;
        await db
          .from('device_tokens')
          .update({
            is_active: false,
            deactivated_reason: errCode,
            deactivated_at: now,
          })
          .eq('id', device.id);
      }

      console.warn('[FCM] Device push failed:', {
        notificationId,
        tokenHash,
        platform: device.platform,
        code: errCode,
        deactivated: isPermanentInvalid,
      });

      await db.from('fcm_delivery_logs').insert({
        notification_id: notificationId,
        user_id: notification.user_id,
        device_token_id: device.id,
        fcm_token_hash: tokenHash,
        status: isPermanentInvalid ? 'invalid_token' : 'failed',
        error_code: errCode,
        error_message: resp.error?.message || 'Push delivery failed',
      });
    }
  }

  return { sent, failed, deactivated, skipped: activeTokens.length - targetDevices.length };
}
