import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { env } from '../config/env.js';
import {
  followedLocationSchema,
  followedLocationUpdateSchema,
  followedLocationBatchSchema,
  deviceTokenSchema,
  refreshDeviceTokenSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { getFirebaseMessagingStatus, hashToken } from '../services/fcmService.js';
import { syncEligibleVerificationRequestsForCitizen } from '../services/communityVerificationService.js';

const router = express.Router();

async function withNotificationsDb(req, fn) {
  let db = req.dbClient || supabaseAdmin;
  let result = await fn(db);
  if (result.error && result.error.code === '42501' && req.accessToken) {
    db = createUserClient(req.accessToken);
    result = await fn(db);
  }
  return result;
}

// Notifications
router.get('/notifications', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await withNotificationsDb(req, (db) =>
      db
        .from('notifications')
        .select('*')
        .eq('user_id', req.profile.id)
        .order('created_at', { ascending: false })
        .limit(50)
    );
    if (error) throw error;
    return sendSuccess(res, 'Notifications retrieved', { notifications: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/notifications/:id/read', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await withNotificationsDb(req, (db) =>
      db
        .from('notifications')
        .update({ is_read: true })
        .eq('id', req.params.id)
        .eq('user_id', req.profile.id)
        .select('*')
        .single()
    );
    if (error || !data) throw new AppError('Notification not found', 404);
    return sendSuccess(res, 'Notification marked as read', { notification: data });
  } catch (err) {
    return next(err);
  }
});

router.delete('/notifications/:id', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await withNotificationsDb(req, (db) =>
      db
        .from('notifications')
        .delete()
        .eq('id', req.params.id)
        .eq('user_id', req.profile.id)
        .select('id')
        .maybeSingle()
    );
    if (error) throw error;
    if (!data) throw new AppError('Notification not found', 404);
    return sendSuccess(res, 'Notification deleted', { deleted_id: data.id });
  } catch (err) {
    return next(err);
  }
});

router.delete('/notifications', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await withNotificationsDb(req, (db) =>
      db
        .from('notifications')
        .delete()
        .eq('user_id', req.profile.id)
        .select('id')
    );
    if (error) throw error;
    return sendSuccess(res, 'All notifications cleared', {
      deleted_count: (data || []).length,
    });
  } catch (err) {
    return next(err);
  }
});

// ============================================================================
// FCM Device Token Management (Multi-device, refresh, logout/account switch)
// ============================================================================
router.get('/notifications/fcm-status', authenticate, async (req, res, next) => {
  try {
    const fcmStatus = getFirebaseMessagingStatus();
    const { data: tokens, error } = await supabaseAdmin
      .from('device_tokens')
      .select('id, platform, app_package_id, device_name, is_active, last_seen_at')
      .eq('user_id', req.profile.id)
      .eq('is_active', true);

    if (error && !['42P01', 'PGRST205'].includes(error.code)) throw error;

    return sendSuccess(res, 'FCM status retrieved', {
      fcm_configured: fcmStatus.configured,
      project_id: fcmStatus.project_id,
      schema_ready: !(error && ['42P01', 'PGRST205'].includes(error.code)),
      active_devices_count: (tokens || []).length,
      devices: tokens || [],
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/notifications/device-token', authenticate, async (req, res, next) => {
  try {
    const parsed = deviceTokenSchema.parse(req.body);
    const now = new Date().toISOString();
    const tokenHash = hashToken(parsed.fcm_token);

    // Prevent account-switch cross-leakage: if the physical device_id or token previously belonged
    // to another account on this same installation, reassign/upsert atomically to req.profile.id.
    const payload = {
      user_id: req.profile.id,
      fcm_token: parsed.fcm_token,
      platform: parsed.platform,
      app_package_id: parsed.app_package_id || env.ANDROID_APP_PACKAGE_ID || 'kudla.eureka.com',
      device_id: parsed.device_id || null,
      device_name: parsed.device_name || null,
      is_active: true,
      deactivated_reason: null,
      deactivated_at: null,
      last_seen_at: now,
    };

    const { data: saved, error } = await supabaseAdmin
      .from('device_tokens')
      .upsert(payload, { onConflict: 'fcm_token' })
      .select('id, user_id, platform, app_package_id, device_id, device_name, is_active, last_seen_at, created_at, updated_at')
      .single();

    if (error) {
      if (['42P01', 'PGRST205'].includes(error.code)) {
        throw new AppError(
          'Device token storage (migration 013_fcm_device_tokens.sql) is not yet applied in Supabase.',
          503
        );
      }
      throw error;
    }

    console.info('[FCM] Device token registered:', {
      userId: req.profile.id,
      platform: saved.platform,
      packageId: saved.app_package_id,
      tokenHash,
    });

    return sendSuccess(res, 'Device token registered for push notifications', { device: saved }, 201);
  } catch (err) {
    return next(err);
  }
});

router.patch('/notifications/device-token/refresh', authenticate, async (req, res, next) => {
  try {
    const parsed = refreshDeviceTokenSchema.parse(req.body);
    const now = new Date().toISOString();

    if (parsed.old_token && parsed.old_token !== parsed.new_token) {
      // Only deactivate old_token if owned by the authenticated user
      await supabaseAdmin
        .from('device_tokens')
        .update({
          is_active: false,
          deactivated_reason: 'token_refreshed',
          deactivated_at: now,
        })
        .eq('fcm_token', parsed.old_token)
        .eq('user_id', req.profile.id);
    }

    const { data: saved, error } = await supabaseAdmin
      .from('device_tokens')
      .upsert(
        {
          user_id: req.profile.id,
          fcm_token: parsed.new_token,
          platform: parsed.platform,
          app_package_id: parsed.app_package_id || env.ANDROID_APP_PACKAGE_ID || 'kudla.eureka.com',
          device_id: parsed.device_id || null,
          device_name: parsed.device_name || null,
          is_active: true,
          deactivated_reason: null,
          deactivated_at: null,
          last_seen_at: now,
        },
        { onConflict: 'fcm_token' }
      )
      .select('id, user_id, platform, app_package_id, device_id, device_name, is_active, last_seen_at, updated_at')
      .single();

    if (error) throw error;
    return sendSuccess(res, 'FCM device token refreshed', { device: saved });
  } catch (err) {
    return next(err);
  }
});

async function handleDeactivateDeviceToken(req, res, next) {
  try {
    const fcmToken = req.body?.fcm_token || req.query?.fcm_token || null;
    const deviceId = req.body?.device_id || req.query?.device_id || null;
    const reason = String(req.body?.reason || 'user_logout').slice(0, 100);

    if (!fcmToken && !deviceId) {
      throw new AppError('Provide fcm_token or device_id to unregister a device.', 400);
    }

    let query = supabaseAdmin
      .from('device_tokens')
      .update({
        is_active: false,
        deactivated_reason: reason,
        deactivated_at: new Date().toISOString(),
      })
      .eq('user_id', req.profile.id);

    if (fcmToken) query = query.eq('fcm_token', fcmToken);
    else query = query.eq('device_id', deviceId);

    const { data, error } = await query.select('id, is_active');
    if (error && !['42P01', 'PGRST205'].includes(error.code)) throw error;

    return sendSuccess(res, 'Device token deactivated', {
      deactivated_count: (data || []).length,
    });
  } catch (err) {
    return next(err);
  }
}

router.post('/notifications/device-token/unregister', authenticate, handleDeactivateDeviceToken);
router.delete('/notifications/device-token', authenticate, handleDeactivateDeviceToken);

// Followed Locations (Frequent Places with owner-only scoping & strict <= 1,000 m cap)
async function insertFollowedLocationRow(payload, userId) {
  const row = {
    label: payload.label,
    locality: payload.locality,
    ward: payload.ward ?? null,
    address: payload.address ?? null,
    latitude: payload.latitude,
    longitude: payload.longitude,
    radius_meters: payload.radius_meters,
    notify_new_issues: payload.notify_new_issues !== false,
    notify_repairs: payload.notify_repairs !== false,
    user_id: userId,
  };

  let { data, error } = await supabaseAdmin
    .from('followed_locations')
    .insert(row)
    .select('*')
    .single();

  if (error && ['42703', 'PGRST204'].includes(error.code) && 'address' in row) {
    const { address: _drop, ...legacyRow } = row;
    const retry = await supabaseAdmin
      .from('followed_locations')
      .insert(legacyRow)
      .select('*')
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  return data;
}

router.get('/followed-locations', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('followed_locations')
      .select('*')
      .eq('user_id', req.profile.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Followed locations retrieved', { locations: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.post('/followed-locations', authenticate, async (req, res, next) => {
  try {
    const parsed = followedLocationSchema.parse(req.body);
    const created = await insertFollowedLocationRow(parsed, req.profile.id);
    await syncEligibleVerificationRequestsForCitizen(req.profile.id, { notifyNewMatches: true }).catch(() => {});
    return sendSuccess(res, 'Location followed', { location: created }, 201);
  } catch (err) {
    return next(err);
  }
});

router.post('/followed-locations/batch', authenticate, async (req, res, next) => {
  try {
    const parsed = followedLocationBatchSchema.parse(req.body);
    const created = [];
    for (const item of parsed.locations) {
      const saved = await insertFollowedLocationRow(item, req.profile.id);
      created.push(saved);
    }
    await syncEligibleVerificationRequestsForCitizen(req.profile.id, { notifyNewMatches: true }).catch(() => {});
    return sendSuccess(res, `Saved ${created.length} frequent location(s)`, { locations: created }, 201);
  } catch (err) {
    return next(err);
  }
});

router.patch('/followed-locations/:id', authenticate, async (req, res, next) => {
  try {
    const parsed = followedLocationUpdateSchema.parse(req.body);
    const updates = { ...parsed };

    let { data, error } = await supabaseAdmin
      .from('followed_locations')
      .update(updates)
      .eq('id', req.params.id)
      .eq('user_id', req.profile.id)
      .select('*')
      .maybeSingle();

    if (error && ['42703', 'PGRST204'].includes(error.code) && 'address' in updates) {
      const { address: _drop, ...legacyUpdates } = updates;
      const retry = await supabaseAdmin
        .from('followed_locations')
        .update(legacyUpdates)
        .eq('id', req.params.id)
        .eq('user_id', req.profile.id)
        .select('*')
        .maybeSingle();
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    if (!data) throw new AppError('Followed location not found', 404);
    await syncEligibleVerificationRequestsForCitizen(req.profile.id, { notifyNewMatches: true }).catch(() => {});
    return sendSuccess(res, 'Followed location updated', { location: data });
  } catch (err) {
    return next(err);
  }
});

router.delete('/followed-locations/:id', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('followed_locations')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.profile.id)
      .select('id')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new AppError('Followed location not found', 404);
    return sendSuccess(res, 'Followed location removed', { deleted_id: data.id });
  } catch (err) {
    return next(err);
  }
});

// Citizen Rewards History
router.get('/rewards', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('reward_transactions')
      .select('*')
      .eq('user_id', req.profile.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Reward history retrieved', {
      points: req.profile.contribution_points || 0,
      badges: req.profile.badges || [],
      transactions: data,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
