import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { inspectionSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(allowed.includes(file.mimetype) ? null : new AppError('Only JPEG, PNG, WEBP allowed', 400), allowed.includes(file.mimetype));
  },
});

// List completed inspections
router.get('/', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('inspections')
      .select(`
        *,
        master_issue:master_issues(id, issue_code, title, locality, status, risk_score, latitude, longitude, address),
        inspector:profiles(id, full_name, role)
      `)
      .order('inspected_at', { ascending: false })
      .limit(100);

    if (error) throw error;
    return sendSuccess(res, 'Inspections retrieved', { inspections: data });
  } catch (err) {
    return next(err);
  }
});

// List Field Verification Requests (Engineer sees own; Admin/Officer sees all)
router.get('/requests', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    let query = supabaseAdmin
      .from('field_verification_requests')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, address, latitude, longitude, status, priority_level,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        ),
        engineer:profiles!field_verification_requests_engineer_id_fkey(id, full_name, email, account_status)
      `)
      .order('created_at', { ascending: false });

    if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
      query = query.eq('engineer_id', req.profile.id);
    }

    const { data, error } = await query;
    if (error) throw error;
    return sendSuccess(res, 'Verification requests retrieved', { requests: data || [] });
  } catch (err) {
    return next(err);
  }
});

// Government Admin/Officer creates Field Engineer Verification Request
router.post(
  '/requests',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { master_issue_id, engineer_id, reason, instructions, deadline } = req.body;
      if (!master_issue_id || !engineer_id || !reason) {
        throw new AppError('master_issue_id, engineer_id, and reason are required', 400);
      }

      // Check engineer exists and is active (not blocked)
      const { data: eng, error: engErr } = await supabaseAdmin
        .from('profiles')
        .select('id, full_name, role, account_status')
        .eq('id', engineer_id)
        .single();

      if (engErr || !eng) throw new AppError('Field engineer not found', 404);
      if (eng.account_status !== 'active') {
        throw new AppError(`Cannot assign: engineer account is ${eng.account_status}`, 400);
      }

      const { data: reqRow, error } = await supabaseAdmin
        .from('field_verification_requests')
        .insert({
          master_issue_id,
          requested_by: req.profile.id,
          engineer_id,
          reason,
          instructions: instructions || null,
          deadline: deadline || null,
          status: 'pending',
        })
        .select('*')
        .single();

      if (error) throw error;

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'awaiting_verification' })
        .eq('id', master_issue_id);

      await supabaseAdmin.from('notifications').insert({
        user_id: engineer_id,
        title: 'New Field Verification Task Assigned',
        message: `You have been assigned to verify an infrastructure report. Reason: ${reason}`,
        type: 'verification',
        related_issue_id: master_issue_id,
      });

      await logAudit({
        user: req.profile,
        action: 'FIELD_VERIFICATION_REQUESTED',
        entityType: 'field_verification_request',
        entityId: reqRow.id,
        relatedIssueId: master_issue_id,
        newValue: { engineer_id, engineer_name: eng.full_name, deadline },
        reason,
      });

      return sendSuccess(res, 'Field engineer verification request sent', { request: reqRow }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

// Submit inspection (supports JSON or multipart images)
router.post(
  '/',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  upload.array('images', 5),
  async (req, res, next) => {
    try {
      const parsed = inspectionSchema.parse(req.body);
      const files = req.files || [];

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('id, status, verification_status, issue_code')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      // Upload inspection photos to kudla360-evidence
      const mediaUrls = [];
      for (const file of files) {
        const ext = file.originalname.split('.').pop() || 'jpg';
        const storagePath = `inspections/${parsed.master_issue_id}/${uuidv4()}.${ext}`;
        const { error: upErr } = await supabaseAdmin.storage
          .from('kudla360-evidence')
          .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

        if (!upErr) {
          const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
          mediaUrls.push(pub.publicUrl);
          await supabaseAdmin.from('report_media').insert({
            master_issue_id: parsed.master_issue_id,
            storage_path: storagePath,
            public_url: pub.publicUrl,
            file_name: file.originalname,
            mime_type: file.mimetype,
            file_size_bytes: file.size,
            media_type: 'inspection',
            uploaded_by: req.profile.id,
          });
        }
      }

      const { data: inspection, error } = await supabaseAdmin
        .from('inspections')
        .insert({
          ...parsed,
          inspector_id: req.profile.id,
          inspector_role: req.profile.role,
          media_urls: mediaUrls,
        })
        .select('*')
        .single();

      if (error) throw error;

      // Mark any pending verification request for this engineer + issue as completed
      if (req.body.verification_request_id) {
        await supabaseAdmin
          .from('field_verification_requests')
          .update({ status: 'completed', inspection_id: inspection.id })
          .eq('id', req.body.verification_request_id);
      } else {
        await supabaseAdmin
          .from('field_verification_requests')
          .update({ status: 'completed', inspection_id: inspection.id })
          .eq('master_issue_id', parsed.master_issue_id)
          .eq('engineer_id', req.profile.id)
          .eq('status', 'pending');
      }

      const statusMap = {
        verified: { verification_status: 'field_verified', status: 'verified' },
        needs_more_evidence: { verification_status: 'urgent_verification_needed', status: 'awaiting_verification' },
        rejected: { verification_status: 'rejected', status: 'rejected_with_reason' },
        emergency_escalated: { verification_status: 'field_verified', status: 'awaiting_approval', is_emergency: true },
      };

      await supabaseAdmin
        .from('master_issues')
        .update(statusMap[parsed.verification_result])
        .eq('id', parsed.master_issue_id);

      const assessment = await assessMasterIssueRisk(parsed.master_issue_id);

      await logAudit({
        user: req.profile,
        action: `INSPECTION_${parsed.verification_result.toUpperCase()}`,
        entityType: 'inspection',
        entityId: inspection.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: {
          verification_result: parsed.verification_result,
          estimated_repair_cost: parsed.estimated_repair_cost,
          photos_count: mediaUrls.length,
        },
        reason: parsed.physical_observations,
      });

      return sendSuccess(res, 'Inspection recorded and issue reassessed', { inspection, assessment }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
