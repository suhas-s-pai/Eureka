import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { authenticate, authorize, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

const applyEngineerSchema = z.object({
  full_name: z.string().min(2, 'Full name is required').max(120),
  email: z.string().email('Valid email is required'),
  contact_number: z.string().min(7, 'Valid contact number is required').max(20),
  qualification: z.string().min(2, 'Engineering qualification is required').max(200),
  specialization: z.string().min(2, 'Engineering specialization is required').max(200),
  years_of_experience: z.coerce.number().int().min(0).max(70),
  license_number: z.string().max(100).optional().nullable(),
  service_area: z.string().min(2, 'Service area is required').max(200),
  previous_experience: z.string().min(5, 'Previous relevant experience is required').max(1500),
  technical_skills: z.string().min(3, 'Technical skills are required').max(1000),
  description: z.string().min(10, 'Application description must be at least 10 characters').max(2000),
});

function mapDbError(err, fallbackMsg) {
  console.error('[FieldEngineerApps DB Error]', { code: err?.code, message: err?.message });
  if (err?.code === '42P01' || err?.code === 'PGRST205') {
    return new AppError(
      'Field Engineer applications table is not initialized. Please run migration 008 in Supabase SQL Editor.',
      503
    );
  }
  if (err?.code === '23505') {
    return new AppError('You already have an active Field Engineer application.', 409);
  }
  if (err?.code === '42501') {
    return new AppError(
      'Database permission denied for Field Engineer applications. Please verify migration 008 RLS and grants.',
      403
    );
  }
  if (err?.code === '23502' || err?.code === '23514' || err?.code === '22P02') {
    return new AppError(err.message || 'Invalid application data.', 400);
  }
  return new AppError(fallbackMsg, 500);
}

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

// Citizen submits a Field Engineer Application
router.post('/apply', authenticate, upload.array('documents', 3), async (req, res, next) => {
  try {
    if (![ROLES.CITIZEN, ROLES.CONTRACTOR].includes(req.profile.role)) {
      throw new AppError('Only citizen accounts can submit a Field Engineer application.', 403);
    }

    const parsed = applyEngineerSchema.parse(req.body);
    let db = req.dbClient || supabaseAdmin;

    // Prevent duplicate active Field Engineer applications
    let { data: existing, error: existErr } = await db
      .from('field_engineer_applications')
      .select('id, application_code, status')
      .eq('user_id', req.profile.id)
      .in('status', ['PENDING', 'UNDER_REVIEW', 'APPROVED'])
      .maybeSingle();

    if (existErr && existErr.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      const retry = await db
        .from('field_engineer_applications')
        .select('id, application_code, status')
        .eq('user_id', req.profile.id)
        .in('status', ['PENDING', 'UNDER_REVIEW', 'APPROVED'])
        .maybeSingle();
      existing = retry.data;
      existErr = retry.error;
    }

    if (existErr) throw mapDbError(existErr, 'Could not verify existing applications.');

    if (existing) {
      throw new AppError(
        `You already have an active Field Engineer application (${existing.application_code} — ${existing.status}).`,
        409
      );
    }

    // Upload supporting documents to Supabase Storage (kudla360-evidence)
    const storageClient = req.accessToken ? createUserClient(req.accessToken) : supabaseAdmin;
    const docUrls = [];
    for (const file of req.files || []) {
      const ext = file.originalname.split('.').pop() || 'bin';
      const storagePath = `engineer-applications/${req.profile.id}/${uuidv4()}.${ext}`;

      let { error: upErr } = await supabaseAdmin.storage
        .from('kudla360-evidence')
        .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

      if (upErr && storageClient) {
        const retryUp = await storageClient.storage
          .from('kudla360-evidence')
          .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });
        upErr = retryUp.error;
      }

      if (upErr) {
        console.error('[FieldEngineerApps Storage Error]', { message: upErr.message });
      } else {
        const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
        docUrls.push({ name: file.originalname, url: pub.publicUrl });
      }
    }

    const { data: application, error } = await db
      .from('field_engineer_applications')
      .insert({
        user_id: req.profile.id,
        ...parsed,
        license_number: parsed.license_number?.trim() || null,
        document_urls: docUrls,
        status: 'PENDING', // Server-enforced initial status
      })
      .select('*')
      .single();

    if (error) throw mapDbError(error, 'Could not save Field Engineer application.');

    // Best-effort notifications & audit log (must not fail submission if secondary insert fails)
    try {
      await db.from('notifications').insert({
        user_id: req.profile.id,
        title: `Field Engineer Application ${application.application_code} Submitted`,
        message: `Your Field Engineer application (${application.specialization}) is PENDING government review.`,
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
          title: `New Field Engineer Request: ${application.full_name}`,
          message: `${application.qualification} (${application.specialization}) applied for ${application.service_area}.`,
          type: 'verification',
        });
      }
    } catch (notifErr) {
      console.warn('[FieldEngineerApps] Notification warning:', notifErr?.message);
    }

    await logAudit({
      user: req.profile,
      action: 'FIELD_ENGINEER_APPLICATION_SUBMITTED',
      entityType: 'field_engineer_application',
      entityId: application.id,
      newValue: {
        application_code: application.application_code,
        qualification: application.qualification,
        specialization: application.specialization,
      },
    });

    return sendSuccess(res, 'Field Engineer application submitted successfully', { application }, 201);
  } catch (err) {
    return next(err);
  }
});

// Citizen views own Field Engineer applications
router.get('/my-application', authenticate, async (req, res, next) => {
  try {
    let db = req.dbClient || supabaseAdmin;
    let { data: applications, error } = await db
      .from('field_engineer_applications')
      .select('*')
      .eq('user_id', req.profile.id)
      .order('created_at', { ascending: false });

    if (error && error.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      const retry = await db
        .from('field_engineer_applications')
        .select('*')
        .eq('user_id', req.profile.id)
        .order('created_at', { ascending: false });
      applications = retry.data;
      error = retry.error;
    }

    if (error) throw mapDbError(error, 'Could not retrieve Field Engineer applications.');
    return sendSuccess(res, 'Field Engineer applications retrieved', { applications: applications || [] });
  } catch (err) {
    return next(err);
  }
});

// Government Admin / Officer views all Field Engineer applications
router.get(
  '/',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const db = req.dbClient || supabaseAdmin;
      const { data, error } = await db
        .from('field_engineer_applications')
        .select('*, applicant:profiles!field_engineer_applications_user_id_fkey(id, full_name, email, role, account_status)')
        .order('created_at', { ascending: false });

      if (error) throw mapDbError(error, 'Could not list Field Engineer applications.');

      const list = data || [];
      const summary = {
        total: list.length,
        pending: list.filter((a) => ['PENDING', 'UNDER_REVIEW'].includes(a.status)).length,
        approved: list.filter((a) => a.status === 'APPROVED').length,
        rejected: list.filter((a) => a.status === 'REJECTED').length,
        suspended: list.filter((a) => a.status === 'SUSPENDED').length,
      };

      return sendSuccess(res, 'Field Engineer applications retrieved', { applications: list, summary });
    } catch (err) {
      return next(err);
    }
  }
);

// Government Admin / Officer approves or rejects a Field Engineer application
router.patch(
  '/:id/review',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { action, feedback, rejection_reason, department_id, assigned_jurisdiction } = req.body;
      if (!['approve', 'reject', 'request_info', 'suspend'].includes(action)) {
        throw new AppError('Invalid review action. Must be approve, reject, request_info, or suspend.', 400);
      }

      const db = req.dbClient || supabaseAdmin;
      const { data: appRow, error: fetchErr } = await db
        .from('field_engineer_applications')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !appRow) throw new AppError('Field Engineer application not found', 404);

      if (action === 'request_info') {
        const infoText = (feedback || rejection_reason || 'Government requested additional supporting details.').trim();
        const { data: updated, error: updErr } = await db
          .from('field_engineer_applications')
          .update({
            status: 'UNDER_REVIEW',
            government_feedback: infoText,
            reviewed_by: req.profile.id,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', appRow.id)
          .select('*')
          .single();

        if (updErr) throw mapDbError(updErr, 'Could not request additional info.');

        await supabaseAdmin.from('notifications').insert({
          user_id: appRow.user_id,
          title: `More Info Requested (${appRow.application_code})`,
          message: infoText,
          type: 'verification',
        });

        await logAudit({
          user: req.profile,
          action: 'FIELD_ENGINEER_APPLICATION_INFO_REQUESTED',
          entityType: 'field_engineer_application',
          entityId: appRow.id,
          reason: infoText,
        });

        return sendSuccess(res, 'Requested additional information from applicant', { application: updated });
      }

      if (action === 'suspend') {
        const reasonText = (rejection_reason || feedback || '').trim();
        if (reasonText.length < 5) {
          throw new AppError('A suspension reason (minimum 5 characters) is required.', 400);
        }

        const { data: updated, error: updErr } = await db
          .from('field_engineer_applications')
          .update({
            status: 'SUSPENDED',
            government_feedback: reasonText,
            reviewed_by: req.profile.id,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', appRow.id)
          .select('*')
          .single();

        if (updErr) throw mapDbError(updErr, 'Could not suspend Field Engineer application.');

        const { error: profSuspErr } = await supabaseAdmin
          .from('profiles')
          .update({ account_status: 'suspended', block_reason: reasonText, blocked_at: new Date().toISOString() })
          .eq('id', appRow.user_id);

        if (profSuspErr && ['42703', 'PGRST204'].includes(profSuspErr.code)) {
          await supabaseAdmin
            .from('profiles')
            .update({ account_status: 'suspended' })
            .eq('id', appRow.user_id);
        }

        await logAudit({
          user: req.profile,
          action: 'FIELD_ENGINEER_APPLICATION_SUSPENDED',
          entityType: 'field_engineer_application',
          entityId: appRow.id,
          reason: reasonText,
        });

        return sendSuccess(res, 'Field Engineer suspended', { application: updated });
      }

      if (action === 'reject') {
        if (!rejection_reason || rejection_reason.trim().length < 5) {
          throw new AppError('A rejection reason (minimum 5 characters) is required.', 400);
        }

        const { data: updated, error: updErr } = await db
          .from('field_engineer_applications')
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

        if (updErr) throw mapDbError(updErr, 'Could not reject Field Engineer application.');

        await supabaseAdmin.from('notifications').insert({
          user_id: appRow.user_id,
          title: `Field Engineer Application Rejected (${appRow.application_code})`,
          message: `Reason: ${rejection_reason.trim()}`,
          type: 'info',
        });

        await logAudit({
          user: req.profile,
          action: 'FIELD_ENGINEER_APPLICATION_REJECTED',
          entityType: 'field_engineer_application',
          entityId: appRow.id,
          reason: rejection_reason.trim(),
        });

        return sendSuccess(res, 'Field Engineer application rejected', { application: updated });
      }

      // Approve: prevent duplicate provisioning & assign authorized engineer role
      const { data: existingProf } = await supabaseAdmin
        .from('profiles')
        .select('id, role, account_status')
        .eq('id', appRow.user_id)
        .maybeSingle();

      if (appRow.status === 'APPROVED' && existingProf?.role === ROLES.ENGINEER && existingProf?.account_status === 'active') {
        throw new AppError(
          `Application ${appRow.application_code} is already approved and provisioned as an active Field Engineer.`,
          409
        );
      }

      const resolvedDepartmentId = department_id || appRow.department_id || null;
      const resolvedJurisdiction = assigned_jurisdiction || appRow.service_area || null;
      const profUpdates = {
        role: ROLES.ENGINEER,
        account_status: 'active',
        ...(resolvedDepartmentId ? { department_id: resolvedDepartmentId } : {}),
        ...(resolvedJurisdiction
          ? { locality: resolvedJurisdiction, assigned_jurisdiction: resolvedJurisdiction }
          : {}),
      };

      let { error: roleErr } = await supabaseAdmin
        .from('profiles')
        .update(profUpdates)
        .eq('id', appRow.user_id);

      if (roleErr && ['42703', 'PGRST204'].includes(roleErr.code)) {
        const fallbackUpdates = {
          role: ROLES.ENGINEER,
          account_status: 'active',
          ...(resolvedDepartmentId ? { department_id: resolvedDepartmentId } : {}),
          ...(resolvedJurisdiction ? { locality: resolvedJurisdiction } : {}),
        };
        const retry = await supabaseAdmin
          .from('profiles')
          .update(fallbackUpdates)
          .eq('id', appRow.user_id);
        roleErr = retry.error;
      }

      if (roleErr) throw mapDbError(roleErr, 'Could not provision engineer role on user profile.');

      const { data: updated, error: updErr } = await db
        .from('field_engineer_applications')
        .update({
          status: 'APPROVED',
          government_feedback: feedback || 'Approved as official KudlaNirmaan Field Engineer.',
          reviewed_by: req.profile.id,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', appRow.id)
        .select('*')
        .single();

      if (updErr) throw mapDbError(updErr, 'Could not finalize Field Engineer approval.');

      await supabaseAdmin.from('notifications').insert({
        user_id: appRow.user_id,
        title: `Field Engineer Application Approved (${appRow.application_code})`,
        message: 'Congratulations! Your Field Engineer application is approved. Sign in to access the Field Engineer Dashboard.',
        type: 'info',
      });

      await logAudit({
        user: req.profile,
        action: 'FIELD_ENGINEER_APPLICATION_APPROVED',
        entityType: 'field_engineer_application',
        entityId: appRow.id,
        newValue: {
          user_id: appRow.user_id,
          assigned_role: ROLES.ENGINEER,
          department_id: department_id || null,
          status: 'APPROVED',
        },
        reason: feedback || null,
      });

      return sendSuccess(res, 'Field Engineer application approved and role provisioned', {
        application: updated,
      });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
