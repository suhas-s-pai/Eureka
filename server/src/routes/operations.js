import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import {
  createWorkOrderSchema,
  assignWorkOrderSchema,
  workProgressSchema,
  repairVerificationSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 4 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(allowed.includes(file.mimetype) ? null : new AppError('Only JPEG, PNG, WEBP allowed', 400), allowed.includes(file.mimetype));
  },
});

async function uploadWorkPhoto(file, workOrderId, kind, userId, masterIssueId) {
  const ext = file.originalname.split('.').pop() || 'jpg';
  const storagePath = `work-orders/${workOrderId}/${kind}-${uuidv4()}.${ext}`;
  const { error } = await supabaseAdmin.storage
    .from('kudla360-evidence')
    .upload(storagePath, file.buffer, { contentType: file.mimetype, upsert: false });

  if (error) return null;
  const { data: pub } = supabaseAdmin.storage.from('kudla360-evidence').getPublicUrl(storagePath);

  await supabaseAdmin.from('report_media').insert({
    master_issue_id: masterIssueId,
    storage_path: storagePath,
    public_url: pub.publicUrl,
    file_name: file.originalname,
    mime_type: file.mimetype,
    file_size_bytes: file.size,
    media_type: kind === 'before' ? 'before_repair' : 'after_repair',
    uploaded_by: userId,
  });

  return pub.publicUrl;
}

// ============================================================================
// RESOURCES (Teams, Equipment, Team Members) & BUDGETS
// ============================================================================
router.get('/resources/teams', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('maintenance_teams')
      .select(`
        *,
        department:departments(id, name, code),
        skills:team_skills(*),
        members:team_members(id, role_in_team, user:profiles(id, full_name, email, role, account_status))
      `)
      .order('name', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Maintenance teams retrieved', { teams: data });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/resources/teams/:teamId/members',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const { user_id, role_in_team = 'member' } = req.body;
      if (!user_id) throw new AppError('user_id is required', 400);

      const { data, error } = await supabaseAdmin
        .from('team_members')
        .upsert({ team_id: req.params.teamId, user_id, role_in_team }, { onConflict: 'team_id,user_id' })
        .select('*')
        .single();

      if (error) throw error;
      return sendSuccess(res, 'Team member assigned', { member: data }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/resources/equipment', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('equipment')
      .select('*, department:departments(id, name), team:maintenance_teams(id, name)')
      .order('code', { ascending: true });
    if (error) throw error;
    return sendSuccess(res, 'Equipment retrieved', { equipment: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/budgets', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('budgets')
      .select('*, department:departments(id, name, code)')
      .order('fiscal_year', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Department budgets retrieved', { budgets: data });
  } catch (err) {
    return next(err);
  }
});

// ============================================================================
// WORK ORDERS & REPAIR WORKFLOW
// ============================================================================
router.get('/work-orders', authenticate, authorize(...OFFICIAL_ROLES), async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('work_orders')
      .select(`
        *,
        master_issue:master_issues(
          id, issue_code, title, description, locality, address, latitude, longitude, risk_score, priority_level, is_emergency,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, media_type)
        ),
        department:departments(id, name, code),
        assignments:work_order_assignments(*, team:maintenance_teams(id, name, base_locality)),
        progress:work_progress(*),
        verifications:repair_verifications(*)
      `)
      .order('created_at', { ascending: false });

    if (error) throw error;

    let workOrders = data || [];

    // Contractors / Maintenance team members see only work orders assigned to them or their team
    if (req.profile.role === ROLES.CONTRACTOR) {
      const { data: myTeams } = await supabaseAdmin
        .from('team_members')
        .select('team_id')
        .eq('user_id', req.profile.id);
      const myTeamIds = new Set((myTeams || []).map((t) => t.team_id));

      workOrders = workOrders.filter(
        (wo) =>
          wo.contractor_id === req.profile.id ||
          (wo.assignments || []).some((a) => a.contractor_id === req.profile.id || myTeamIds.has(a.team_id))
      );
    }

    return sendSuccess(res, 'Work orders retrieved', { work_orders: workOrders });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/work-orders',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const parsed = createWorkOrderSchema.parse(req.body);

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('id, department_id, issue_code')
        .eq('id', parsed.master_issue_id)
        .single();

      if (!issue) throw new AppError('Master issue not found', 404);

      const deptId = parsed.department_id || issue.department_id;
      const { data: budget } = await supabaseAdmin
        .from('budgets')
        .select('id')
        .eq('department_id', deptId)
        .maybeSingle();

      const { data: wo, error } = await supabaseAdmin
        .from('work_orders')
        .insert({
          master_issue_id: parsed.master_issue_id,
          department_id: deptId,
          budget_id: budget?.id || null,
          created_by: req.profile.id,
          approved_by: req.profile.id,
          title: parsed.title,
          work_description: parsed.work_description,
          instructions: req.body.instructions || null,
          required_equipment: req.body.required_equipment || null,
          estimated_cost: parsed.estimated_cost,
          approved_budget: parsed.approved_budget ?? parsed.estimated_cost,
          status: req.body.team_id ? 'assigned' : 'work_order_created',
          start_date: parsed.start_date || new Date().toISOString().slice(0, 10),
          target_completion_date: parsed.target_completion_date || null,
        })
        .select('*')
        .single();

      if (error) throw error;

      // Optional immediate team assignment from Assign Work modal
      if (req.body.team_id) {
        await supabaseAdmin.from('work_order_assignments').insert({
          work_order_id: wo.id,
          team_id: req.body.team_id,
          contractor_id: req.body.contractor_id || null,
          assigned_by: req.profile.id,
          notes: req.body.instructions || null,
        });

        // Notify team members
        const { data: members } = await supabaseAdmin
          .from('team_members')
          .select('user_id')
          .eq('team_id', req.body.team_id);
        for (const m of members || []) {
          await supabaseAdmin.from('notifications').insert({
            user_id: m.user_id,
            title: `New Work Order Assigned: ${wo.work_order_code}`,
            message: `${wo.title} (${issue.issue_code}) has been assigned to your team.`,
            type: 'repair',
            related_issue_id: parsed.master_issue_id,
          });
        }
      }

      await supabaseAdmin
        .from('master_issues')
        .update({ status: req.body.team_id ? 'assigned' : 'work_order_created' })
        .eq('id', parsed.master_issue_id);

      await logAudit({
        user: req.profile,
        action: 'WORK_ORDER_CREATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: parsed.master_issue_id,
        newValue: { work_order_code: wo.work_order_code, estimated_cost: wo.estimated_cost, team_id: req.body.team_id || null },
      });

      return sendSuccess(res, 'Work order created successfully', { work_order: wo }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/work-orders/:id/assign',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER, ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res, next) => {
    try {
      const parsed = assignWorkOrderSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin
        .from('work_orders')
        .select('*')
        .eq('id', req.params.id)
        .single();

      if (!wo) throw new AppError('Work order not found', 404);

      const { data: assignment, error } = await supabaseAdmin
        .from('work_order_assignments')
        .insert({
          work_order_id: wo.id,
          team_id: parsed.team_id || null,
          contractor_id: parsed.contractor_id || null,
          assigned_by: req.profile.id,
          notes: parsed.notes || null,
        })
        .select('*')
        .single();

      if (error) throw error;

      await supabaseAdmin
        .from('work_orders')
        .update({
          status: 'assigned',
          contractor_id: parsed.contractor_id || wo.contractor_id,
        })
        .eq('id', wo.id);

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'assigned' })
        .eq('id', wo.master_issue_id);

      if (parsed.team_id) {
        const { data: members } = await supabaseAdmin
          .from('team_members')
          .select('user_id')
          .eq('team_id', parsed.team_id);
        for (const m of members || []) {
          await supabaseAdmin.from('notifications').insert({
            user_id: m.user_id,
            title: `Work Order Assigned: ${wo.work_order_code}`,
            message: `${wo.title} is now assigned to your maintenance team.`,
            type: 'repair',
            related_issue_id: wo.master_issue_id,
          });
        }
      }

      await logAudit({
        user: req.profile,
        action: 'WORK_ORDER_ASSIGNED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { team_id: parsed.team_id, contractor_id: parsed.contractor_id },
      });

      return sendSuccess(res, 'Work order assigned', { assignment });
    } catch (err) {
      return next(err);
    }
  }
);

// Worker Start Work
router.post(
  '/work-orders/:id/start',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const { data: wo } = await supabaseAdmin.from('work_orders').select('*').eq('id', req.params.id).single();
      if (!wo) throw new AppError('Work order not found', 404);

      const { data: updated, error } = await supabaseAdmin
        .from('work_orders')
        .update({
          status: 'in_progress',
          started_at: wo.started_at || new Date().toISOString(),
        })
        .eq('id', wo.id)
        .select('*')
        .single();

      if (error) throw error;

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'in_progress' })
        .eq('id', wo.master_issue_id);

      await logAudit({
        user: req.profile,
        action: 'WORK_STARTED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
      });

      return sendSuccess(res, 'Work started and marked In Progress', { work_order: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Worker Upload Completion Proof (Before + After photos to kudla360-evidence)
router.post(
  '/work-orders/:id/submit-completion',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.DEPARTMENT_OFFICER, ROLES.GOVERNMENT_ADMIN),
  upload.fields([
    { name: 'before_image', maxCount: 2 },
    { name: 'after_image', maxCount: 2 },
  ]),
  async (req, res, next) => {
    try {
      const { data: wo } = await supabaseAdmin.from('work_orders').select('*').eq('id', req.params.id).single();
      if (!wo) throw new AppError('Work order not found', 404);

      const beforeFiles = req.files?.before_image || [];
      const afterFiles = req.files?.after_image || [];

      const beforeUrls = [];
      for (const f of beforeFiles) {
        const u = await uploadWorkPhoto(f, wo.id, 'before', req.profile.id, wo.master_issue_id);
        if (u) beforeUrls.push(u);
      }

      const afterUrls = [];
      for (const f of afterFiles) {
        const u = await uploadWorkPhoto(f, wo.id, 'after', req.profile.id, wo.master_issue_id);
        if (u) afterUrls.push(u);
      }

      const statusNote = req.body.completion_description || req.body.remarks || 'Repair work completed and submitted for government approval.';
      const costIncurred = Number(req.body.actual_cost_incurred || 0);

      const { data: progress, error } = await supabaseAdmin
        .from('work_progress')
        .insert({
          work_order_id: wo.id,
          updated_by: req.profile.id,
          progress_percent: 100,
          status_note: statusNote,
          actual_cost_incurred: costIncurred,
          before_media_urls: beforeUrls,
          after_media_urls: afterUrls,
        })
        .select('*')
        .single();

      if (error) throw error;

      // Never allow workers to mark issue as resolved themselves
      await supabaseAdmin
        .from('work_orders')
        .update({
          status: 'awaiting_government_approval',
          submitted_at: new Date().toISOString(),
          actual_cost: Number(wo.actual_cost || 0) + costIncurred,
          actual_completion_date: req.body.completion_date || new Date().toISOString().slice(0, 10),
        })
        .eq('id', wo.id);

      await supabaseAdmin
        .from('master_issues')
        .update({ status: 'awaiting_repair_verification' })
        .eq('id', wo.master_issue_id);

      // Notify government admins
      const { data: admins } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .in('role', [ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER])
        .eq('account_status', 'active');

      for (const adm of admins || []) {
        await supabaseAdmin.from('notifications').insert({
          user_id: adm.id,
          title: `Completion Submitted: ${wo.work_order_code}`,
          message: `Repair team submitted completion proof for ${wo.title}. Awaiting government verification.`,
          type: 'verification',
          related_issue_id: wo.master_issue_id,
        });
      }

      await logAudit({
        user: req.profile,
        action: 'REPAIR_SUBMITTED_FOR_APPROVAL',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { before_photos: beforeUrls.length, after_photos: afterUrls.length },
        reason: statusNote,
      });

      return sendSuccess(res, 'Completion evidence submitted for government approval', {
        progress,
        before_urls: beforeUrls,
        after_urls: afterUrls,
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/work-orders/:id/progress',
  authenticate,
  authorize(ROLES.CONTRACTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.DEPARTMENT_OFFICER, ROLES.GOVERNMENT_ADMIN),
  async (req, res, next) => {
    try {
      const parsed = workProgressSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin.from('work_orders').select('*').eq('id', req.params.id).single();
      if (!wo) throw new AppError('Work order not found', 404);

      const { data: progress, error } = await supabaseAdmin
        .from('work_progress')
        .insert({
          work_order_id: wo.id,
          updated_by: req.profile.id,
          progress_percent: parsed.progress_percent,
          status_note: parsed.status_note,
          materials_used: parsed.materials_used,
          actual_cost_incurred: parsed.actual_cost_incurred,
        })
        .select('*')
        .single();

      if (error) throw error;

      const newStatus =
        parsed.mark_completed || parsed.progress_percent === 100
          ? 'awaiting_government_approval'
          : 'in_progress';

      await supabaseAdmin
        .from('work_orders')
        .update({
          status: newStatus,
          actual_cost: Number(wo.actual_cost || 0) + Number(parsed.actual_cost_incurred || 0),
          actual_completion_date:
            newStatus === 'awaiting_government_approval' ? new Date().toISOString().slice(0, 10) : null,
        })
        .eq('id', wo.id);

      await supabaseAdmin
        .from('master_issues')
        .update({ status: newStatus === 'awaiting_government_approval' ? 'awaiting_repair_verification' : 'in_progress' })
        .eq('id', wo.master_issue_id);

      await logAudit({
        user: req.profile,
        action: newStatus === 'awaiting_government_approval' ? 'REPAIR_SUBMITTED_FOR_APPROVAL' : 'WORK_PROGRESS_UPDATED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { progress_percent: parsed.progress_percent, status: newStatus },
        reason: parsed.status_note,
      });

      return sendSuccess(res, 'Repair progress recorded', { progress, status: newStatus });
    } catch (err) {
      return next(err);
    }
  }
);

// Government Verification & Approval of Completed Work
router.post(
  '/work-orders/:id/verify',
  authenticate,
  authorize(ROLES.FIELD_INSPECTOR, ROLES.MAINTENANCE_SUPERVISOR, ROLES.ENGINEER, ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = repairVerificationSchema.parse(req.body);
      const { data: wo } = await supabaseAdmin
        .from('work_orders')
        .select('*, progress:work_progress(*)')
        .eq('id', req.params.id)
        .single();

      if (!wo) throw new AppError('Work order not found', 404);

      const { data: verification, error } = await supabaseAdmin
        .from('repair_verifications')
        .insert({
          work_order_id: wo.id,
          master_issue_id: wo.master_issue_id,
          verified_by: req.profile.id,
          verification_status: parsed.verification_status,
          observations: parsed.observations,
        })
        .select('*')
        .single();

      if (error) throw error;

      const isApproved = parsed.verification_status === 'approved_resolved';
      const nextStatus = isApproved ? 'resolved' : 'reopened';

      await supabaseAdmin
        .from('work_orders')
        .update({
          status: isApproved ? 'approved' : 'rejected',
          rejection_reason: isApproved ? null : parsed.observations,
        })
        .eq('id', wo.id);

      const { data: issue } = await supabaseAdmin
        .from('master_issues')
        .select('id, issue_code, title, reopened_count, priority_level, is_emergency, category:issue_categories(slug, name)')
        .eq('id', wo.master_issue_id)
        .single();

      await supabaseAdmin
        .from('master_issues')
        .update({
          status: nextStatus,
          resolved_at: isApproved ? new Date().toISOString() : null,
          reopened_count: isApproved ? issue?.reopened_count || 0 : (issue?.reopened_count || 0) + 1,
        })
        .eq('id', wo.master_issue_id);

      // Find latest completion photo URL if available
      const latestProgress = (wo.progress || []).sort(
        (a, b) => new Date(b.created_at) - new Date(a.created_at)
      )[0];
      const completionPhotoUrl = latestProgress?.after_media_urls?.[0] || null;

      if (isApproved) {
        // Determine configurable reward points
        const { data: rewardRules } = await supabaseAdmin
          .from('reward_configurations')
          .select('*')
          .eq('is_active', true);

        const catSlug = issue?.category?.slug;
        const isHighPriority = issue?.is_emergency || ['critical', 'high'].includes(issue?.priority_level);
        const matchingRule =
          (isHighPriority && rewardRules?.find((r) => r.rule_key === 'resolved_high_priority')) ||
          rewardRules?.find((r) => r.category_slug === catSlug) ||
          rewardRules?.find((r) => r.rule_key === 'valid_accepted_report');

        const awardPoints = matchingRule?.points || 50;
        const ruleKey = matchingRule?.rule_key || 'resolved_default';

        // Credit reporting citizens (never twice for the same report & rule)
        const { data: linkedReports } = await supabaseAdmin
          .from('reports')
          .select('id, reporter_id, report_code')
          .eq('master_issue_id', wo.master_issue_id);

        for (const rpt of linkedReports || []) {
          const { data: existingTx } = await supabaseAdmin
            .from('reward_transactions')
            .select('id')
            .eq('user_id', rpt.reporter_id)
            .eq('related_report_id', rpt.id)
            .eq('rule_key', ruleKey)
            .maybeSingle();

          let creditedForCitizen = 0;
          if (!existingTx) {
            const { error: txErr } = await supabaseAdmin.from('reward_transactions').insert({
              user_id: rpt.reporter_id,
              points: awardPoints,
              reason: `Resolved & approved: ${issue?.issue_code} (${rpt.report_code})`,
              related_report_id: rpt.id,
              rule_key: ruleKey,
              transaction_type: 'earned',
            });
            if (!txErr) {
              creditedForCitizen = awardPoints;
              const { data: prof } = await supabaseAdmin
                .from('profiles')
                .select('contribution_points')
                .eq('id', rpt.reporter_id)
                .single();
              await supabaseAdmin
                .from('profiles')
                .update({ contribution_points: (prof?.contribution_points || 0) + awardPoints })
                .eq('id', rpt.reporter_id);
            }
          }

          // Send citizen resolution notification with completion photo & reward details
          await supabaseAdmin.from('notifications').insert({
            user_id: rpt.reporter_id,
            title: `Issue ${issue?.issue_code} Resolved & Verified!`,
            message: `Your reported issue "${issue?.title}" has been repaired and approved by the government.${
              creditedForCitizen > 0 ? ` You earned +${creditedForCitizen} reward points!` : ''
            }`,
            type: 'reward',
            related_issue_id: wo.master_issue_id,
            related_report_id: rpt.id,
            metadata: {
              issue_code: issue?.issue_code,
              work_order_code: wo.work_order_code,
              completion_photo_url: completionPhotoUrl,
              points_awarded: creditedForCitizen,
              observations: parsed.observations,
            },
          });
        }
      } else {
        // Notify assigned team/contractor of rejection
        if (wo.contractor_id) {
          await supabaseAdmin.from('notifications').insert({
            user_id: wo.contractor_id,
            title: `Work Order ${wo.work_order_code} Rejected — Action Needed`,
            message: `Government rejected completion: ${parsed.observations}`,
            type: 'repair',
            related_issue_id: wo.master_issue_id,
          });
        }
      }

      await logAudit({
        user: req.profile,
        action: isApproved ? 'REPAIR_VERIFIED_RESOLVED' : 'REPAIR_REJECTED_REOPENED',
        entityType: 'work_order',
        entityId: wo.id,
        relatedIssueId: wo.master_issue_id,
        newValue: { status: nextStatus, completion_photo_url: completionPhotoUrl },
        reason: parsed.observations,
      });

      return sendSuccess(res, `Repair verification complete: ${nextStatus}`, { verification, status: nextStatus });
    } catch (err) {
      return next(err);
    }
  }
);

export default router;
