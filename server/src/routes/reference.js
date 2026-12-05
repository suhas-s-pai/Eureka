import express from 'express';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { optionalAuth, requireSupabase } from '../middleware/auth.js';
import { sendSuccess } from '../utils/apiResponse.js';

const router = express.Router();

function getDb(req) {
  return req.dbClient || (req.accessToken ? createUserClient(req.accessToken) : null) || supabaseAdmin;
}

router.get('/categories', requireSupabase, optionalAuth, async (req, res, next) => {
  try {
    let db = getDb(req);
    let { data, error } = await db
      .from('issue_categories')
      .select('*, default_department:departments(id, name, code)')
      .eq('is_active', true)
      .order('display_order', { ascending: true });

    if (error && error.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      const retry = await db
        .from('issue_categories')
        .select('*, default_department:departments(id, name, code)')
        .eq('is_active', true)
        .order('display_order', { ascending: true });
      data = retry.data;
      error = retry.error;
    }

    if (error) throw error;
    return sendSuccess(res, 'Categories retrieved', { categories: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.get('/departments', requireSupabase, optionalAuth, async (req, res, next) => {
  try {
    const { data, error } = await getDb(req)
      .from('departments')
      .select('*')
      .order('name', { ascending: true });
    if (error) throw error;
    const activeDepartments = (data || []).filter((d) => d.is_active !== false);
    return sendSuccess(res, 'Departments retrieved', { departments: activeDepartments });
  } catch (err) {
    return next(err);
  }
});

router.get('/jurisdictions', requireSupabase, optionalAuth, async (req, res, next) => {
  try {
    const { data, error } = await getDb(req)
      .from('jurisdictions')
      .select('*')
      .order('code', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Jurisdictions retrieved', { jurisdictions: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.get('/leaderboard', requireSupabase, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, locality, contribution_points, badges')
      .eq('role', 'citizen')
      .eq('account_status', 'active')
      .order('contribution_points', { ascending: false })
      .limit(10);
    if (error) throw error;
    return sendSuccess(res, 'Citizen leaderboard retrieved', { leaderboard: data || [] });
  } catch (err) {
    return next(err);
  }
});

// Reverse-geocode GPS coordinates to a readable Mangalore address via Nominatim
router.get('/reverse-geocode', optionalAuth, async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ success: false, message: 'Valid lat and lng query parameters are required.' });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'KudlaNirmaan/1.0 (Civic Infrastructure Platform, Mangalore)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return sendSuccess(res, 'Reverse geocode fallback', {
        address: `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
        locality: 'Mangalore',
        provider: 'coordinates-fallback',
      });
    }

    const json = await resp.json();
    const addr = json.address || {};
    const locality =
      addr.suburb || addr.neighbourhood || addr.quarter || addr.city_district || addr.town || addr.city || 'Mangalore';
    const roadPart = [addr.road, addr.suburb, addr.city || addr.town].filter(Boolean).join(', ');

    return sendSuccess(res, 'Location reverse-geocoded', {
      address: roadPart || json.display_name || `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
      locality,
      display_name: json.display_name || null,
      provider: 'nominatim',
    });
  } catch {
    return sendSuccess(res, 'Reverse geocode fallback', {
      address: `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`,
      locality: 'Mangalore',
      provider: 'coordinates-fallback',
    });
  }
});

export default router;
