import express from 'express';
import { supabaseAdmin } from '../config/supabase.js';
import { requireSupabase } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';

const router = express.Router();

router.get('/categories', requireSupabase, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('issue_categories')
      .select('*, default_department:departments(id, name, code)')
      .eq('is_active', true)
      .order('display_order', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Categories retrieved', { categories: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/departments', requireSupabase, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('departments')
      .select('*')
      .order('name', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Departments retrieved', { departments: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/jurisdictions', requireSupabase, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('jurisdictions')
      .select('*')
      .order('code', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Jurisdictions retrieved', { jurisdictions: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/leaderboard', requireSupabase, async (req, res, next) => {
  try {
    // Only expose non-PII display name, locality, points, and badges
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, locality, contribution_points, badges')
      .eq('role', 'citizen')
      .eq('account_status', 'active')
      .order('contribution_points', { ascending: false })
      .limit(10);
    if (error) throw error;
    return sendSuccess(res, 'Citizen leaderboard retrieved', { leaderboard: data });
  } catch (err) {
    return next(err);
  }
});

export default router;
