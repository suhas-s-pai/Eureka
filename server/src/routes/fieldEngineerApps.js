import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { authenticate, authorize, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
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

    // Prevent duplicate active Field Engineer applications
    const { data: existing } = await supabaseAdmin
      .from('field_engineer_applications')
      .select('id, application_code, status')
      .eq('user_id', req.profile.id)
      .in('status', ['PENDING', 'UNDER_REVIEW', 'APPROVED'])
      .maybeSingle();

    if (existing) {
      throw new AppError(
        `You already have an active Field Engineer application (${existing.application_code} — ${existing.status}).`,
        409
      );
    }

    // Upload supporting documents to Supabase Storage
    const docUrls = [];
    for (const file of req.files || []) {
      const ext = file.originalname.split('.').pop() || 'bin';
      const storagePath = `engineer-applications/${req.profile.id}/${uuidv4()}.${ext}`;
      const { error: upErr } = await supabaseAdmin.storage
        .from('kudla360-evidence')
        .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

      if (!upErr) {
        const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
        docUrls.push({ name: file.originalname, url: pub.publicUrl });
      }
    }

    const { data: application, error } = await supabaseAdmin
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

    if (error) throw error;

    await supabaseAdmin.from('notifications').insert({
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
    const db = req.dbClient || supabaseAdmin;
    const { data: applications, error } = await db
      .from('field_engineer_applications')
      .select('*')
      .eq('user_id', req.profile.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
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
      const { data, error } = await supabaseAdmin
        .from('field_engineer_applications')
        .select('*, applicant:profiles!field_engineer_applications_user_id_fkey(id, full_name, email, role, account_status)')
        .order('created_at', { ascending: false });

      if (error) throw error;

      const list = data || [];
      const summary = {
        total: list.length,
        pending: list.filter((a) => ['PENDING', 'UNDER_REVIEW'].includes(a.status)).length,
        approved: list.filter((a) => a.status === 'APPROVED').length,
        rejected: list.filter((a) => a.status === 'REJECTED').length,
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
      const { action, feedback, rejection_reason } = req.body;
      if (!['approve', 'reject'].includes(action)) {
        throw new AppError('Invalid review action. Must be approve or reject.', 400);
      }

      const { data: appRow, error: fetchErr } = await supabaseAdmin
        .from('field_engineer_applications')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !appRow) throw new AppError('Field Engineer application not found', 404);

      if (action === 'reject') {
        if (!rejection_reason || rejection_reason.trim().length < 5) {
          throw new AppError('A rejection reason (minimum 5 characters) is required.', 400);
        }

        const { data: updated, error: updErr } = await supabaseAdmin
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

        if (updErr) throw updErr;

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

      // Approve: provision authorized engineer role securely on backend
      await supabaseAdmin
        .from('profiles')
        .update({ role: ROLES.ENGINEER, account_status: 'active' })
        .eq('id', appRow.user_id);

      const { data: updated, error: updErr } = await supabaseAdmin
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

      if (updErr) throw updErr;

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
        newValue: { user_id: appRow.user_id, assigned_role: ROLES.ENGINEER, status: 'APPROVED' },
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
