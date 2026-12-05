import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { authenticate, authorize, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';

function mapTeamDbError(err, fallbackMsg) {
  console.error('[RepairTeams DB Error]', { code: err?.code, message: err?.message });
  if (err?.code === '42P01' || err?.code === 'PGRST205') {
    return new AppError('Repair team applications table is not initialized. Please run migration 004 in Supabase SQL Editor.', 503);
  }
  if (err?.code === '23505') {
    return new AppError('You already have an active Repair Team application.', 409);
  }
  if (err?.code === '42501') {
    return new AppError('Database permission denied for Repair Team applications.', 403);
  }
  return new AppError(fallbackMsg, 500);
}

const router = express.Router();

const TEAM_CATEGORIES = [
  'Road and Pothole Repair',
  'Drainage and Sewerage',
  'Streetlight and Electrical Maintenance',
  'Water Pipeline Maintenance',
  'Waste Management',
  'General Infrastructure Maintenance',
];

const applySchema = z.object({
  team_name: z.string().min(3, 'Team name must be at least 3 characters').max(150),
  team_category: z.enum(TEAM_CATEGORIES),
  leader_name: z.string().min(2).max(120),
  contact_number: z.string().min(7).max(20),
  email: z.string().email(),
  team_size: z.coerce.number().int().min(1).max(100),
  member_details: z.string().max(1500).optional().nullable(),
  service_area: z.string().min(2).max(200),
  experience: z.string().min(2).max(500),
  description: z.string().min(10, 'Description must be at least 10 characters').max(2000),
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 3 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    cb(
      allowed.includes(file.mimetype) ? null : new AppError('Only JPEG, PNG, WEBP, or PDF files allowed', 400),
      allowed.includes(file.mimetype)
    );
  },
});

// Citizen submits a Repair Team Registration application
router.post('/apply', authenticate, upload.array('documents', 3), async (req, res, next) => {
  try {
    if (![ROLES.CITIZEN, ROLES.ENGINEER].includes(req.profile.role)) {
      throw new AppError('Only citizen accounts can apply to register as a repair team.', 403);
    }

    const parsed = applySchema.parse(req.body);
    let db = req.dbClient || supabaseAdmin;

    // Prevent duplicate active applications
    let { data: existing, error: existErr } = await db
      .from('repair_team_applications')
      .select('id, application_code, status')
      .eq('user_id', req.profile.id)
      .in('status', ['PENDING', 'UNDER_REVIEW', 'APPROVED'])
      .maybeSingle();

    if (existErr && existErr.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      const retry = await db
        .from('repair_team_applications')
        .select('id, application_code, status')
        .eq('user_id', req.profile.id)
        .in('status', ['PENDING', 'UNDER_REVIEW', 'APPROVED'])
        .maybeSingle();
      existing = retry.data;
      existErr = retry.error;
    }

    if (existErr) throw mapTeamDbError(existErr, 'Could not verify existing team applications.');

    if (existing) {
      throw new AppError(
        `You already have an active application (${existing.application_code} — ${existing.status}).`,
        409
      );
    }

    // Upload supporting documents to Supabase Storage
    const docUrls = [];
    for (const file of req.files || []) {
      const ext = file.originalname.split('.').pop() || 'bin';
      const storagePath = `team-applications/${req.profile.id}/${uuidv4()}.${ext}`;
      const { error: upErr } = await supabaseAdmin.storage
        .from('kudla360-evidence')
        .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

      if (!upErr) {
        const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
        docUrls.push({ name: file.originalname, url: pub.publicUrl });
      }
    }

    const { data: application, error } = await db
      .from('repair_team_applications')
      .insert({
        user_id: req.profile.id,
        ...parsed,
        document_urls: docUrls,
        status: 'PENDING', // Server-enforced initial status
      })
      .select('*')
      .single();

    if (error) throw mapTeamDbError(error, 'Could not save Repair Team application.');

    await supabaseAdmin.from('notifications').insert({
      user_id: req.profile.id,
      title: `Repair Team Application ${application.application_code} Submitted`,
      message: `Your application for "${application.team_name}" is PENDING government review.`,
      type: 'info',
    });

    const { data: admins } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .in('role', [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER])
      .eq('account_status', 'active');

    for (const adm of admins || []) {
      await supabaseAdmin.from('notifications').insert({
        user_id: adm.id,
        title: `New Team Application: ${application.team_name}`,
        message: `${application.leader_name} applied under ${application.team_category} (${application.service_area}).`,
        type: 'verification',
      });
    }

    await logAudit({
      user: req.profile,
      action: 'REPAIR_TEAM_APPLICATION_SUBMITTED',
      entityType: 'repair_team_application',
      entityId: application.id,
      newValue: { application_code: application.application_code, team_name: application.team_name },
    });

    return sendSuccess(res, 'Repair team application submitted successfully', { application }, 201);
  } catch (err) {
    return next(err);
  }
});

// Citizen views their own applications
router.get('/my-application', authenticate, async (req, res, next) => {
  try {
    const { data: applications, error } = await supabaseAdmin
      .from('repair_team_applications')
      .select('*')
      .eq('user_id', req.profile.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return sendSuccess(res, 'Applications retrieved', { applications: applications || [] });
  } catch (err) {
    return next(err);
  }
});

// Government Admin / Officer views all Repair Team Applications
router.get(
  '/applications',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { data, error } = await supabaseAdmin
        .from('repair_team_applications')
        .select('*, applicant:profiles!repair_team_applications_user_id_fkey(id, full_name, email, role, account_status)')
        .order('created_at', { ascending: false });

      if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
        return sendSuccess(res, 'Repair team applications table not yet initialized', {
          applications: [],
          summary: { total: 0, pending: 0, approved: 0, rejected: 0, suspended: 0 },
          schema_ready: false,
          warning: 'Repair team applications table (migration 004) is not yet initialized in Supabase.',
        });
      }

      if (error) throw error;

      const list = data || [];
      const summary = {
        total: list.length,
        pending: list.filter((a) => ['PENDING', 'UNDER_REVIEW'].includes(a.status)).length,
        approved: list.filter((a) => a.status === 'APPROVED').length,
        rejected: list.filter((a) => a.status === 'REJECTED').length,
        suspended: list.filter((a) => a.status === 'SUSPENDED').length,
      };

      return sendSuccess(res, 'Repair team applications retrieved', {
        applications: list,
        summary,
        schema_ready: true,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Government Admin approves, rejects, requests info, or suspends a team application
router.patch(
  '/applications/:id/review',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { action, feedback, rejection_reason } = req.body;
      if (!['approve', 'reject', 'request_info', 'suspend'].includes(action)) {
        throw new AppError('Invalid review action. Must be approve, reject, request_info, or suspend.', 400);
      }

      const { data: appRow, error: fetchErr } = await supabaseAdmin
        .from('repair_team_applications')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !appRow) throw new AppError('Application not found', 404);

      if (action === 'reject' && (!rejection_reason || rejection_reason.trim().length < 5)) {
        throw new AppError('A rejection reason (minimum 5 characters) is required.', 400);
      }

      if (action === 'approve') {
        if (appRow.status === 'APPROVED' && appRow.approved_team_id) {
          throw new AppError(`Application ${appRow.application_code} is already approved and provisioned.`, 409);
        }

        // 1. Create or activate maintenance_teams record (fallback safely if extended columns unmigrated)
        let { data: team, error: teamErr } = await supabaseAdmin
          .from('maintenance_teams')
          .upsert(
            {
              name: appRow.team_name,
              leader_id: appRow.user_id,
              category: appRow.team_category,
              service_area: appRow.service_area,
              base_locality: appRow.service_area,
              contact_phone: appRow.contact_number,
              capacity_jobs: Math.max(3, appRow.team_size),
              status: 'available',
              team_type: 'external',
              approval_status: 'approved',
              expertise: appRow.experience || appRow.team_category,
              is_suspended: false,
              suspension_reason: null,
            },
            { onConflict: 'name' }
          )
          .select('*')
          .single();

        if (teamErr && ['42703', 'PGRST204'].includes(teamErr.code)) {
          const retryTeam = await supabaseAdmin
            .from('maintenance_teams')
            .upsert(
              {
                name: appRow.team_name,
                capacity_jobs: Math.max(3, appRow.team_size),
                status: 'available',
                base_locality: appRow.service_area,
                contact_phone: appRow.contact_number,
              },
              { onConflict: 'name' }
            )
            .select('*')
            .single();
          team = retryTeam.data;
          teamErr = retryTeam.error;
        }

        if (teamErr) throw teamErr;

        // 2. Add leader to team_members
        await supabaseAdmin
          .from('team_members')
          .upsert({ team_id: team.id, user_id: appRow.user_id, role_in_team: 'leader' }, { onConflict: 'team_id,user_id' });

        // 3. Assign worker/team-leader role securely on backend
        await supabaseAdmin
          .from('profiles')
          .update({ role: ROLES.CONTRACTOR, account_status: 'active' })
          .eq('id', appRow.user_id);

        // 4. Update application status
        const { data: updated, error: updErr } = await supabaseAdmin
          .from('repair_team_applications')
          .update({
            status: 'APPROVED',
            approved_team_id: team.id,
            government_feedback: feedback || 'Approved as official KudlaNirmaan repair team.',
            reviewed_by: req.profile.id,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', appRow.id)
          .select('*')
          .single();

        if (updErr) throw updErr;

        await supabaseAdmin.from('notifications').insert({
          user_id: appRow.user_id,
          title: `Team Approved: ${appRow.team_name}`,
          message: 'Congratulations! Your repair team application has been approved. Sign in to access the Worker Dashboard.',
          type: 'info',
        });

        await logAudit({
          user: req.profile,
          action: 'REPAIR_TEAM_APPROVED',
          entityType: 'repair_team_application',
          entityId: appRow.id,
          newValue: { team_id: team.id, leader_id: appRow.user_id, status: 'APPROVED' },
          reason: feedback || null,
        });

        return sendSuccess(res, 'Repair team approved and activated', { application: updated, team });
      }

      if (action === 'reject') {
        const { data: updated, error: updErr } = await supabaseAdmin
          .from('repair_team_applications')
          .update({
            status: 'REJECTED',
            rejection_reason: rejection_reason.trim(),
            government_feedback: feedback || rejection_reason.trim(),
            reviewed_by: req.profile.id,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', appRow.id)
          .select('*')
          .single();

        if (updErr) throw updErr;

        await supabaseAdmin.from('notifications').insert({
          user_id: appRow.user_id,
          title: `Team Application Rejected: ${appRow.team_name}`,
          message: `Reason: ${rejection_reason.trim()}`,
          type: 'info',
        });

        await logAudit({
          user: req.profile,
          action: 'REPAIR_TEAM_REJECTED',
          entityType: 'repair_team_application',
          entityId: appRow.id,
          reason: rejection_reason.trim(),
        });

        return sendSuccess(res, 'Repair team application rejected', { application: updated });
      }

      if (action === 'request_info') {
        const { data: updated, error: updErr } = await supabaseAdmin
          .from('repair_team_applications')
          .update({
            status: 'UNDER_REVIEW',
            government_feedback: feedback || 'Government requested additional supporting information.',
            reviewed_by: req.profile.id,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', appRow.id)
          .select('*')
          .single();

        if (updErr) throw updErr;

        await supabaseAdmin.from('notifications').insert({
          user_id: appRow.user_id,
          title: `More Info Requested: ${appRow.team_name}`,
          message: feedback || 'Please review government feedback on your team application.',
          type: 'verification',
        });

        return sendSuccess(res, 'Requested additional information from applicant', { application: updated });
      }

      // Suspend Team
      const reasonText = rejection_reason || feedback || 'Suspended by Government Administrator';
      const { data: updated, error: updErr } = await supabaseAdmin
        .from('repair_team_applications')
        .update({
          status: 'SUSPENDED',
          government_feedback: reasonText,
          reviewed_by: req.profile.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', appRow.id)
        .select('*')
        .single();

      if (updErr) throw updErr;

      if (appRow.approved_team_id) {
        await supabaseAdmin
          .from('maintenance_teams')
          .update({ is_suspended: true, suspension_reason: reasonText, status: 'on_leave' })
          .eq('id', appRow.approved_team_id);
      }

      const { error: suspProfErr } = await supabaseAdmin
        .from('profiles')
        .update({ account_status: 'suspended', block_reason: reasonText, blocked_at: new Date().toISOString() })
        .eq('id', appRow.user_id);

      if (suspProfErr && ['42703', 'PGRST204'].includes(suspProfErr.code)) {
        await supabaseAdmin
          .from('profiles')
          .update({ account_status: 'suspended' })
          .eq('id', appRow.user_id);
      }

      await supabaseAdmin.from('notifications').insert({
        user_id: appRow.user_id,
        title: `Repair Team Suspended: ${appRow.team_name}`,
        message: `Access suspended. Reason: ${reasonText}`,
        type: 'emergency',
      });

      await logAudit({
        user: req.profile,
        action: 'REPAIR_TEAM_SUSPENDED',
        entityType: 'repair_team_application',
        entityId: appRow.id,
        reason: reasonText,
      });

      return sendSuccess(res, 'Repair team suspended', { application: updated });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
