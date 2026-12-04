import express from 'express';
import { authenticate } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { followedLocationSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';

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

// Followed Locations
router.get('/followed-locations', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('followed_locations')
      .select('*')
      .eq('user_id', req.profile.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Followed locations retrieved', { locations: data });
  } catch (err) {
    return next(err);
  }
});

router.post('/followed-locations', authenticate, async (req, res, next) => {
  try {
    const parsed = followedLocationSchema.parse(req.body);
    const { data, error } = await supabaseAdmin
      .from('followed_locations')
      .insert({ ...parsed, user_id: req.profile.id })
      .select('*')
      .single();
    if (error) throw error;
    return sendSuccess(res, 'Location followed', { location: data }, 201);
  } catch (err) {
    return next(err);
  }
});

router.delete('/followed-locations/:id', authenticate, async (req, res, next) => {
  try {
    const { error } = await supabaseAdmin
      .from('followed_locations')
      .delete()
      .eq('id', req.params.id)
      .eq('user_id', req.profile.id);
    if (error) throw error;
    return sendSuccess(res, 'Followed location removed');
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
