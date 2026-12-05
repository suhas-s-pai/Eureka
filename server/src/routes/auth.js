import express from 'express';
import { authenticate, ROLE_PERMISSIONS } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

// Get authenticated user's profile, permissions, and repair team application status
router.get('/me', authenticate, async (req, res, next) => {
  try {
    const db = req.dbClient || supabaseAdmin;
    const [{ data: teamApp }, { data: engineerApp }, { data: approvedTeam }, { data: deptRow }] = await Promise.all([
      db
        .from('repair_team_applications')
        .select('*')
        .eq('user_id', req.profile.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from('field_engineer_applications')
        .select('*')
        .eq('user_id', req.profile.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from('maintenance_teams')
        .select('*, department:departments(id, name, code)')
        .eq('leader_id', req.profile.id)
        .maybeSingle(),
      req.profile.department_id
        ? supabaseAdmin
            .from('departments')
            .select('id, name, code')
            .eq('id', req.profile.department_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const enrichedProfile = {
      ...req.profile,
      department: deptRow || null,
    };

    return sendSuccess(res, 'Authenticated profile retrieved', {
      profile: enrichedProfile,
      permissions: ROLE_PERMISSIONS[req.profile.role] || [],
      team_application: teamApp || null,
      engineer_application: engineerApp || null,
      approved_team: approvedTeam || null,
    });
  } catch (err) {
    return next(err);
  }
});

// Get role-permission matrix
router.get('/permissions', (req, res) => {
  return sendSuccess(res, 'Role-permission matrix', { roles: ROLE_PERMISSIONS });
});

// Update own profile (non-role fields only)
router.patch('/profile', authenticate, async (req, res, next) => {
  try {
    const { full_name, phone, locality, ward, notification_prefs } = req.body;
    const updates = {};
    if (full_name !== undefined) updates.full_name = String(full_name).trim();
    if (phone !== undefined) updates.phone = phone ? String(phone).trim() : null;
    if (locality !== undefined) updates.locality = locality ? String(locality).trim() : null;
    if (ward !== undefined) updates.ward = ward ? String(ward).trim() : null;
    if (notification_prefs !== undefined) updates.notification_prefs = notification_prefs;

    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update(updates)
      .eq('id', req.profile.id)
      .select('*')
      .single();

    if (error) throw error;
    return sendSuccess(res, 'Profile updated successfully', { profile: data });
  } catch (err) {
    return next(err);
  }
});

// Request account deletion (marks account for admin review)
router.post('/request-deletion', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update({ account_status: 'deletion_requested' })
      .eq('id', req.profile.id)
      .select('id, email, account_status')
      .single();

    if (error) throw error;

    await logAudit({
      user: req.profile,
      action: 'ACCOUNT_DELETION_REQUESTED',
      entityType: 'profile',
      entityId: req.profile.id,
      reason: req.body?.reason || 'User requested account deletion',
    });

    return sendSuccess(res, 'Account deletion request submitted', { profile: data });
  } catch (err) {
    return next(err);
  }
});

export default router;
