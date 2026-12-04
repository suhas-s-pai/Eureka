import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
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

// List inspections (Engineers see ONLY own; Gov Admins/Officers/Auditors see all)
router.get('/', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const db = req.dbClient || supabaseAdmin;
    let query = db
      .from('inspections')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, status, risk_score, latitude, longitude, address,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        ),
        inspector:profiles!inspections_inspector_id_fkey(id, full_name, email, role),
        verification_request:field_verification_requests!inspections_verification_request_id_fkey(id, request_code, reason, instructions, status)
      `)
      .order('inspected_at', { ascending: false })
      .limit(100);

    if ([ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
      query = query.eq('inspector_id', req.profile.id);
    }

    const { data, error } = await query;
    if (error) throw error;
    return sendSuccess(res, 'Inspections retrieved', { inspections: data || [] });
  } catch (err) {
    return next(err);
  }
});

// List Field Verification Requests (Engineer sees ONLY own; Admin/Officer sees all)
router.get('/requests', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const db = req.dbClient || supabaseAdmin;
    let query = db
      .from('field_verification_requests')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, address, latitude, longitude, status, priority_level, first_reported_at,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        ),
        engineer:profiles!field_verification_requests_engineer_id_fkey(id, full_name, email, account_status),
        inspection:inspections!field_verification_requests_inspection_id_fkey(*)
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
          status: 'assigned',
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
        title: `New Inspection Task Assigned (${reqRow.request_code || 'INS'})`,
        message: `You have been assigned to inspect an infrastructure issue. Reason: ${reason}`,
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

// Field Engineer starts an assigned inspection task
router.post(
  '/requests/:id/start',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.ENGINEER),
  async (req, res, next) => {
    try {
      const db = req.dbClient || supabaseAdmin;
      const { data: task, error: fetchErr } = await db
        .from('field_verification_requests')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !task) throw new AppError('Inspection task not found', 404);
      if (task.engineer_id !== req.profile.id) {
        throw new AppError('Access denied: this inspection task is not assigned to you.', 403);
      }

      const { data: updated, error } = await db
        .from('field_verification_requests')
        .update({
          status: 'in_progress',
          started_at: task.started_at || new Date().toISOString(),
        })
        .eq('id', task.id)
        .select('*')
        .single();

      if (error) throw error;
      return sendSuccess(res, 'Inspection started', { request: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Field Engineer submits inspection report (Pending Government Verification)
router.post(
  '/',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  upload.array('images', 5),
  async (req, res, next) => {
    try {
      const parsed = inspectionSchema.parse(req.body);
      const files = req.files || [];
      const db = req.dbClient || supabaseAdmin;

      if (parsed.verification_request_id && [ROLES.FIELD_INSPECTOR, ROLES.ENGINEER].includes(req.profile.role)) {
        const { data: task } = await db
          .from('field_verification_requests')
          .select('id, engineer_id')
          .eq('id', parsed.verification_request_id)
          .single();
        if (!task || task.engineer_id !== req.profile.id) {
          throw new AppError('Access denied: cannot submit inspection for another engineer task.', 403);
        }
      }

      const { data: issue } = await db
        .from('master_issues')
        .select('id, status, verification_status, issue_code')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      // Upload captured inspection photos to kudla360-evidence
      const storageClient = req.accessToken ? createUserClient(req.accessToken) : supabaseAdmin;
      const mediaUrls = [];
      for (const file of files) {
        const ext = file.originalname.split('.').pop() || 'jpg';
        const storagePath = `inspections/${parsed.master_issue_id}/${uuidv4()}.${ext}`;
        let { error: upErr } = await supabaseAdmin.storage
          .from('kudla360-evidence')
          .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

        if (upErr && storageClient) {
          const retryUp = await storageClient.storage
            .from('kudla360-evidence')
            .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });
          upErr = retryUp.error;
        }

        if (!upErr) {
          const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);
          mediaUrls.push(pub.publicUrl);
          await db.from('report_media').insert({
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

      const outcome = parsed.inspection_outcome || (parsed.verification_result === 'rejected' ? 'issue_not_found' : 'issue_confirmed');
      const verificationResult =
        parsed.verification_result || (outcome === 'issue_confirmed' ? 'verified' : 'rejected');

      // Field Engineer cannot approve their own inspection — always pending_verification
      const { data: inspection, error } = await db
        .from('inspections')
        .insert({
          master_issue_id: parsed.master_issue_id,
          verification_request_id: parsed.verification_request_id || null,
          inspector_id: req.profile.id,
          inspector_role: req.profile.role,
          inspection_type: parsed.inspection_type,
          physical_observations: parsed.physical_observations,
          technical_notes: parsed.technical_notes || null,
          recommended_method: parsed.recommended_method || null,
          estimated_repair_cost: parsed.estimated_repair_cost ?? null,
          estimated_duration_hours: parsed.estimated_duration_hours ?? null,
          verification_result: verificationResult,
          inspection_outcome: outcome,
          actual_latitude: parsed.actual_latitude ?? null,
          actual_longitude: parsed.actual_longitude ?? null,
          gps_accuracy_meters: parsed.gps_accuracy_meters ?? null,
          location_captured_at: parsed.location_captured_at || new Date().toISOString(),
          reverse_geocoded_address: parsed.reverse_geocoded_address || null,
          government_review_status: 'pending_verification',
          media_urls: mediaUrls,
        })
        .select('*')
        .single();

      if (error) throw error;

      // Update task status to report_submitted
      if (parsed.verification_request_id) {
        await db
          .from('field_verification_requests')
          .update({
            status: 'report_submitted',
            submitted_at: new Date().toISOString(),
            inspection_id: inspection.id,
          })
          .eq('id', parsed.verification_request_id);
      }

      // Notify Government Admins
      const { data: admins } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .in('role', [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER])
        .eq('account_status', 'active');

      for (const adm of admins || []) {
        await supabaseAdmin.from('notifications').insert({
          user_id: adm.id,
          title: `Inspection Report Submitted (${issue.issue_code})`,
          message: `${req.profile.full_name} submitted inspection findings (${outcome.replace(/_/g, ' ')}). Pending Government Verification.`,
          type: 'verification',
          related_issue_id: parsed.master_issue_id,
        });
      }

      await logAudit({
        user: req.profile,
        action: 'INSPECTION_REPORT_SUBMITTED',
        entityType: 'inspection',
        entityId: inspection.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: {
          inspection_outcome: outcome,
          photos_count: mediaUrls.length,
          government_review_status: 'pending_verification',
        },
        reason: parsed.physical_observations,
      });

      return sendSuccess(
        res,
        'Inspection report submitted — Pending Government Verification',
        { inspection },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Government Admin/Officer Approves or Rejects a submitted Inspection Report
router.patch(
  '/:id/review',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const { action, rejection_reason } = req.body;
      if (!['approve', 'reject'].includes(action)) {
        throw new AppError('Invalid action. Must be approve or reject.', 400);
      }

      if (action === 'reject' && (!rejection_reason || rejection_reason.trim().length < 5)) {
        throw new AppError('A rejection reason (minimum 5 characters) is required.', 400);
      }

      const { data: inspection, error: fetchErr } = await supabaseAdmin
        .from('inspections')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (fetchErr || !inspection) throw new AppError('Inspection report not found', 404);

      const isApproved = action === 'approve';
      const now = new Date().toISOString();

      const { data: updatedInsp, error: updErr } = await supabaseAdmin
        .from('inspections')
        .update({
          government_review_status: isApproved ? 'approved' : 'rejected',
          government_rejection_reason: isApproved ? null : rejection_reason.trim(),
          reviewed_by: req.profile.id,
          reviewed_at: now,
        })
        .eq('id', inspection.id)
        .select('*')
        .single();

      if (updErr) throw updErr;

      if (inspection.verification_request_id) {
        await supabaseAdmin
          .from('field_verification_requests')
          .update({
            status: isApproved ? 'approved' : 'rejected',
            government_decision_reason: isApproved ? 'Approved by Government Administration' : rejection_reason.trim(),
            reviewed_by: req.profile.id,
            reviewed_at: now,
          })
          .eq('id', inspection.verification_request_id);
      }

      if (isApproved) {
        const isConfirmed = inspection.inspection_outcome !== 'issue_not_found' && inspection.verification_result !== 'rejected';
        await supabaseAdmin
          .from('master_issues')
          .update(
            isConfirmed
              ? { verification_status: 'field_verified', status: 'verified' }
              : { verification_status: 'rejected', status: 'rejected_with_reason' }
          )
          .eq('id', inspection.master_issue_id);

        await assessMasterIssueRisk(inspection.master_issue_id);
      }

      await supabaseAdmin.from('notifications').insert({
        user_id: inspection.inspector_id,
        title: isApproved ? 'Inspection Report Approved' : 'Inspection Report Rejected',
        message: isApproved
          ? 'Your inspection findings have been approved by the Government Administration.'
          : `Your inspection report was rejected. Reason: ${rejection_reason.trim()}`,
        type: 'verification',
        related_issue_id: inspection.master_issue_id,
      });

      await logAudit({
        user: req.profile,
        action: isApproved ? 'INSPECTION_APPROVED' : 'INSPECTION_REJECTED',
        entityType: 'inspection',
        entityId: inspection.id,
        relatedIssueId: inspection.master_issue_id,
        reason: isApproved ? 'Approved by government' : rejection_reason.trim(),
      });

      return sendSuccess(
        res,
        isApproved ? 'Inspection approved and issue updated' : 'Inspection rejected',
        { inspection: updatedInsp }
      );
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
