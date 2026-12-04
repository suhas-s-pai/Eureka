import express from 'express';
import { authenticate, authorize, optionalAuth, requireSupabase, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import {
  validationVoteSchema,
  verifyComplaintSchema,
  executionPathSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';
import {
  isIssueVerified,
  syncLinkedReportsStatus,
  notifyLinkedCitizens,
} from '../services/workflowGuards.js';

const router = express.Router();

// List master issues with filters, search, sorting, and pagination (reporter PII never exposed)
router.get('/', requireSupabase, optionalAuth, async (req, res, next) => {
  try {
    const {
      category_id,
      department_id,
      jurisdiction_id,
      status,
      priority_level,
      verification_status,
      community_verified,
      include_pending_community,
      search,
      sort_by = 'risk_score',
      sort_dir = 'desc',
      page = 1,
      limit = 20,
    } = req.query;

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 20));
    const from = (pageNum - 1) * limitNum;
    const to = from + limitNum - 1;

    const isOfficial = req.profile && OFFICIAL_ROLES.includes(req.profile.role);
    const selectClause = isOfficial
      ? `
        *,
        category:issue_categories(id, name, slug, icon_name),
        department:departments(id, name, code),
        jurisdiction:jurisdictions(id, name, code, authority_name),
        media:report_media(id, public_url, media_type),
        work_orders:work_orders(id, work_order_code, status, assignments:work_order_assignments(team:maintenance_teams(id, name)))
      `
      : `
        *,
        category:issue_categories(id, name, slug, icon_name),
        department:departments(id, name, code),
        jurisdiction:jurisdictions(id, name, code, authority_name),
        media:report_media(id, public_url, media_type)
      `;

    let db = req.dbClient || supabaseAdmin;
    let query = db
      .from('master_issues')
      .select(selectClause, { count: 'exact' });

    if (category_id) query = query.eq('category_id', category_id);
    if (department_id) query = query.eq('department_id', department_id);
    if (jurisdiction_id) query = query.eq('jurisdiction_id', jurisdiction_id);
    if (status) {
      query = query.eq('status', status);
    } else if (include_pending_community === 'false') {
      query = query.neq('status', 'community_verification');
    }
    if (priority_level) query = query.eq('priority_level', priority_level);
    if (verification_status) query = query.eq('verification_status', verification_status);
    if (community_verified === 'true') {
      query = query.eq('verification_status', 'community_verified');
    }
    if (search) {
      query = query.or(
        `issue_code.ilike.%${search}%,title.ilike.%${search}%,locality.ilike.%${search}%,address.ilike.%${search}%`
      );
    }

    const allowedSorts = ['risk_score', 'evidence_confidence', 'report_count', 'first_reported_at', 'created_at'];
    const sortCol = allowedSorts.includes(sort_by) ? sort_by : 'risk_score';
    query = query.order('is_emergency', { ascending: false }).order(sortCol, { ascending: sort_dir === 'asc' });
    query = query.range(from, to);

    let { data, error, count } = await query;
    if (error && error.code === '42501' && req.accessToken) {
      db = createUserClient(req.accessToken);
      let retryQuery = db
        .from('master_issues')
        .select(selectClause, { count: 'exact' });
      if (category_id) retryQuery = retryQuery.eq('category_id', category_id);
      if (department_id) retryQuery = retryQuery.eq('department_id', department_id);
      if (jurisdiction_id) retryQuery = retryQuery.eq('jurisdiction_id', jurisdiction_id);
      if (status) {
        retryQuery = retryQuery.eq('status', status);
      } else if (include_pending_community === 'false') {
        retryQuery = retryQuery.neq('status', 'community_verification');
      }
      if (priority_level) retryQuery = retryQuery.eq('priority_level', priority_level);
      if (verification_status) retryQuery = retryQuery.eq('verification_status', verification_status);
      if (community_verified === 'true') {
        retryQuery = retryQuery.eq('verification_status', 'community_verified');
      }
      if (search) {
        retryQuery = retryQuery.or(
          `issue_code.ilike.%${search}%,title.ilike.%${search}%,locality.ilike.%${search}%,address.ilike.%${search}%`
        );
      }
      retryQuery = retryQuery.order('is_emergency', { ascending: false }).order(sortCol, { ascending: sort_dir === 'asc' }).range(from, to);
      const retry = await retryQuery;
      data = retry.data;
      error = retry.error;
      count = retry.count;
    }
    if (error) throw error;

    const issueRows = Array.isArray(data) ? data : [];
    const distinctReportersByIssue = new Map();
    const submissionCountByIssue = new Map();

    if (issueRows.length > 0 && supabaseAdmin) {
      const issueIds = issueRows.map((i) => i.id).filter(Boolean);
      try {
        const { data: reportSummaryRows, error: repSumErr } = await supabaseAdmin
          .from('reports')
          .select('master_issue_id, reporter_id')
          .in('master_issue_id', issueIds);

        if (!repSumErr && Array.isArray(reportSummaryRows)) {
          for (const row of reportSummaryRows) {
            if (!row?.master_issue_id) continue;
            submissionCountByIssue.set(
              row.master_issue_id,
              (submissionCountByIssue.get(row.master_issue_id) || 0) + 1
            );
            const reporterId =
              typeof row.reporter_id === 'string' ? row.reporter_id.trim() : row.reporter_id;
            if (!reporterId) continue;
            if (!distinctReportersByIssue.has(row.master_issue_id)) {
              distinctReportersByIssue.set(row.master_issue_id, new Set());
            }
            distinctReportersByIssue.get(row.master_issue_id).add(reporterId);
          }
        }
      } catch {
        // Keep issue list intact even if aggregate confirmation lookup fails
      }
    }

    const enrichedIssues = issueRows.map((issue) => {
      const distinctCount = distinctReportersByIssue.has(issue.id)
        ? distinctReportersByIssue.get(issue.id).size
        : 0;
      const fallbackCount = submissionCountByIssue.get(issue.id) || 0;
      const reportCount = Number(issue.report_count ?? fallbackCount);
      const eligibleForGovReview =
        issue.status === 'community_verification'
          ? distinctCount >= 2
          : issue.status !== 'rejected_with_reason';

      return {
        ...issue,
        report_count: reportCount,
        distinct_citizen_confirmations: distinctCount,
        eligible_for_government_review: eligibleForGovReview,
      };
    });

    return sendSuccess(res, 'Master issues retrieved', {
      issues: enrichedIssues,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / limitNum),
      },
    });
  } catch (err) {
    return next(err);
  }
});

// Nearby issues using PostGIS RPC
router.get('/nearby', requireSupabase, async (req, res, next) => {
  try {
    const lat = Number(req.query.lat) || 12.8698;
    const lng = Number(req.query.lng) || 74.843;
    const radius = Math.min(15000, Math.max(100, Number(req.query.radius) || 3000));
    const categoryId = req.query.category_id || null;

    const { data, error } = await supabaseAdmin.rpc('find_nearby_master_issues', {
      lat,
      lng,
      radius_meters: radius,
      filter_category_id: categoryId,
    });

    if (error) throw error;
    const filtered =
      req.query.include_pending_community === 'true'
        ? data || []
        : (data || []).filter((i) => i.status !== 'community_verification');
    return sendSuccess(res, 'Nearby issues retrieved', { issues: filtered });
  } catch (err) {
    return next(err);
  }
});

// Full master issue detail (also safely resolves individual report IDs for authorized callers)
router.get('/:id', requireSupabase, optionalAuth, async (req, res, next) => {
  try {
    const isOfficial = req.profile && OFFICIAL_ROLES.includes(req.profile.role);

    const loadMasterIssueById = async (targetIssueId) => {
      const { data: issueRow, error: issueErr } = await supabaseAdmin
        .from('master_issues')
        .select(`
          *,
          category:issue_categories(*),
          department:departments(*),
          jurisdiction:jurisdictions(*),
          media:report_media(id, public_url, file_name, media_type, created_at),
          risk_assessments:risk_assessments(*),
          validations:community_validations(id, vote_type, reason, created_at)
        `)
        .eq('id', targetIssueId)
        .maybeSingle();

      if (issueErr) throw issueErr;
      if (!issueRow) return null;

      // Load optional related collections safely without letting unmigrated columns mask the issue
      try {
        const { data: insp } = await supabaseAdmin
          .from('inspections')
          .select('*, inspector:profiles!inspections_inspector_id_fkey(id, full_name, email, role)')
          .eq('master_issue_id', issueRow.id);
        issueRow.inspections = insp || [];
      } catch {
        issueRow.inspections = [];
      }

      try {
        const { data: wos } = await supabaseAdmin
          .from('work_orders')
          .select(`
            *,
            assignments:work_order_assignments(*, team:maintenance_teams(id, name, base_locality, contact_phone)),
            progress:work_progress(*),
            verifications:repair_verifications(*)
          `)
          .eq('master_issue_id', issueRow.id);
        issueRow.work_orders = wos || [];
      } catch {
        issueRow.work_orders = [];
      }

      // Load aggregate distinct citizen confirmation count (without exposing reporter PII to non-officials)
      try {
        const { data: thresholdRows, error: thresholdErr } = await supabaseAdmin
          .from('reports')
          .select('id, reporter_id')
          .eq('master_issue_id', issueRow.id);
        if (!thresholdErr && Array.isArray(thresholdRows)) {
          const distinctCount = new Set(
            thresholdRows
              .map((r) => r?.reporter_id)
              .filter((id) => (typeof id === 'string' ? id.trim().length > 0 : Boolean(id)))
          ).size;
          issueRow.distinct_citizen_confirmations = distinctCount;
          issueRow.eligible_for_government_review =
            issueRow.status === 'community_verification'
              ? distinctCount >= 2
              : issueRow.status !== 'rejected_with_reason';
          if (issueRow.report_count == null) {
            issueRow.report_count = thresholdRows.length;
          }
        }
      } catch {
        issueRow.distinct_citizen_confirmations = 0;
        issueRow.eligible_for_government_review =
          issueRow.status !== 'community_verification' && issueRow.status !== 'rejected_with_reason';
      }

      return issueRow;
    };

    let issue = await loadMasterIssueById(req.params.id);
    let individualReport = null;

    // If ID matches an individual citizen report rather than a master_issue, resolve it for authorized users
    if (!issue) {
      const { data: rpt, error: rptErr } = await supabaseAdmin
        .from('reports')
        .select(`
          *,
          category:issue_categories(id, name, slug),
          media:report_media(id, public_url, file_name, media_type, created_at),
          evidence_analysis:evidence_analysis(*)
        `)
        .eq('id', req.params.id)
        .maybeSingle();

      if (rptErr) throw rptErr;
      if (!rpt) throw new AppError('Master issue not found', 404);

      if (!req.profile || (rpt.reporter_id !== req.profile.id && !isOfficial)) {
        throw new AppError('Authentication required to view private citizen report details.', req.profile ? 403 : 401);
      }

      individualReport = rpt;
      if (rpt.master_issue_id) {
        issue = await loadMasterIssueById(rpt.master_issue_id);
      }
    }

    if (!issue && individualReport) {
      return sendSuccess(res, 'Individual citizen report retrieved (awaiting consolidation)', {
        issue: null,
        report: individualReport,
        linked_reports: [],
        evidence_analysis: individualReport.evidence_analysis || [],
        repair_requests: [],
        verification_requests: [],
        audit_history: [],
      });
    }

    if (!issue) throw new AppError('Master issue not found', 404);

    // Only officials see linked individual reports, AI analysis internals, assignments, & audit history
    let linkedReports = [];
    let evidenceAnalysis = [];
    let repairRequests = [];
    let verificationRequests = [];
    let auditHistory = [];

    if (isOfficial) {
      const [rptsRes, evRes, fvRes, auditsRes, rrRes] = await Promise.allSettled([
        supabaseAdmin
          .from('issue_reports')
          .select(
            '*, report:reports(id, report_code, reporter_role, title, description, severity_observation, traffic_exposure_note, is_accident_prone, gps_accuracy_meters, location_captured_at, evidence_capture_method, address, locality, ward, verification_status, status, created_at, reporter:profiles!reports_reporter_id_fkey(id, full_name, locality))'
          )
          .eq('master_issue_id', issue.id),
        supabaseAdmin
          .from('evidence_analysis')
          .select('*')
          .eq('master_issue_id', issue.id)
          .order('analyzed_at', { ascending: false }),
        supabaseAdmin
          .from('field_verification_requests')
          .select(`
            *,
            engineer:profiles!field_verification_requests_engineer_id_fkey(
              id, full_name, email, phone, role, locality, account_status,
              department:departments(id, name, code)
            ),
            inspection:inspections!field_verification_requests_inspection_id_fkey(*)
          `)
          .eq('master_issue_id', issue.id)
          .order('created_at', { ascending: false }),
        supabaseAdmin
          .from('audit_logs')
          .select('*')
          .eq('related_issue_id', issue.id)
          .order('created_at', { ascending: false })
          .limit(50),
        supabaseAdmin
          .from('repair_requests')
          .select(`
            *,
            team:maintenance_teams(id, name, category, base_locality, status, contact_phone),
            work_order:work_orders!repair_requests_work_order_id_fkey(id, work_order_code, status)
          `)
          .eq('master_issue_id', issue.id)
          .order('created_at', { ascending: false }),
      ]);

      linkedReports = rptsRes.status === 'fulfilled' ? rptsRes.value.data || [] : [];
      evidenceAnalysis = evRes.status === 'fulfilled' ? evRes.value.data || [] : [];
      verificationRequests = fvRes.status === 'fulfilled' ? fvRes.value.data || [] : [];
      auditHistory = auditsRes.status === 'fulfilled' ? auditsRes.value.data || [] : [];
      repairRequests = rrRes.status === 'fulfilled' ? rrRes.value.data || [] : [];
    }

    return sendSuccess(res, 'Master issue details retrieved', {
      issue,
      ...(individualReport ? { report: individualReport } : {}),
      linked_reports: linkedReports,
      evidence_analysis: evidenceAnalysis,
      repair_requests: repairRequests,
      verification_requests: verificationRequests,
      audit_history: auditHistory,
    });
  } catch (err) {
    return next(err);
  }
});

// Government Official verifies, rejects, or requests more info for an incoming complaint
router.post(
  '/:id/verify',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = verifyComplaintSchema.parse(req.body);
      const issueId = req.params.id;
      const notes = parsed.notes?.trim() || null;

      if (['reject', 'needs_info'].includes(parsed.decision) && (!notes || notes.length < 5)) {
        throw new AppError('Please provide notes or a reason (minimum 5 characters).', 400);
      }

      const { data: issue, error: fetchErr } = await supabaseAdmin
        .from('master_issues')
        .select('id, issue_code, title, status, verification_status')
        .eq('id', issueId)
        .single();

      if (fetchErr || !issue) throw new AppError('Master issue not found', 404);

      if (parsed.decision === 'verify' && issue.status === 'community_verification') {
        const { data: confirmRows, error: confirmErr } = await supabaseAdmin
          .from('reports')
          .select('id, reporter_id')
          .eq('master_issue_id', issueId);
        if (confirmErr) throw confirmErr;

        const distinctCount = new Set(
          (confirmRows || [])
            .map((r) => r?.reporter_id)
            .filter((id) => (typeof id === 'string' ? id.trim().length > 0 : Boolean(id)))
        ).size;

        if (distinctCount < 2) {
          throw new AppError(
            'Cannot verify this incident yet: at least 2 distinct citizen confirmations are required before government review and approval.',
            400
          );
        }
      }

      const now = new Date().toISOString();
      let issueUpdates;
      let reportUpdates;
      let auditAction;
      let citizenTitle;
      let citizenMsg;

      if (parsed.decision === 'verify') {
        issueUpdates = {
          verification_status: 'official_verified',
          status: 'verified',
          verified_by: req.profile.id,
          verified_at: now,
          verification_notes: notes || 'Verified by Government Official in Incoming Reports.',
        };
        reportUpdates = { verification_status: 'verified', status: 'verified' };
        auditAction = 'COMPLAINT_VERIFIED';
        citizenTitle = `Complaint ${issue.issue_code} Verified`;
        citizenMsg = `Your reported issue "${issue.title}" has been verified by the government and is moving to resolution assignment.`;
      } else if (parsed.decision === 'reject') {
        issueUpdates = {
          verification_status: 'rejected',
          status: 'rejected_with_reason',
          verified_by: req.profile.id,
          verified_at: now,
          verification_notes: notes,
        };
        reportUpdates = { verification_status: 'rejected', status: 'rejected_with_reason' };
        auditAction = 'COMPLAINT_REJECTED';
        citizenTitle = `Complaint ${issue.issue_code} Rejected`;
        citizenMsg = `Your report "${issue.title}" was closed after review. Reason: ${notes}`;
      } else {
        issueUpdates = {
          verification_status: 'urgent_verification_needed',
          status: 'awaiting_verification',
          verification_notes: notes,
        };
        reportUpdates = { verification_status: 'needs_info', status: 'awaiting_verification' };
        auditAction = 'COMPLAINT_NEEDS_MORE_INFO';
        citizenTitle = `Additional Details Requested (${issue.issue_code})`;
        citizenMsg = `Government requested additional information for "${issue.title}": ${notes}`;
      }

      let { data: updated, error: updErr } = await supabaseAdmin
        .from('master_issues')
        .update(issueUpdates)
        .eq('id', issueId)
        .select('*')
        .single();

      // Graceful fallback if migration 010 columns/constraints aren't applied yet
      if (updErr && (updErr.code === '23514' || updErr.code === '42703')) {
        const fallbackUpdates = {
          verification_status: parsed.decision === 'verify' ? 'field_verified' : issueUpdates.verification_status,
          status: issueUpdates.status,
        };
        const retry = await supabaseAdmin
          .from('master_issues')
          .update(fallbackUpdates)
          .eq('id', issueId)
          .select('*')
          .single();
        updated = retry.data;
        updErr = retry.error;
      }

      if (updErr) throw updErr;

      await syncLinkedReportsStatus(supabaseAdmin, issueId, reportUpdates);
      await notifyLinkedCitizens(supabaseAdmin, issueId, {
        title: citizenTitle,
        message: citizenMsg,
        type: 'verification',
      });

      await logAudit({
        user: req.profile,
        action: auditAction,
        entityType: 'master_issue',
        entityId: issueId,
        relatedIssueId: issueId,
        previousValue: { status: issue.status, verification_status: issue.verification_status },
        newValue: { status: updated.status, verification_status: updated.verification_status },
        reason: notes,
      });

      return sendSuccess(res, `Complaint ${parsed.decision} recorded`, { issue: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Persist the selected execution path on a verified complaint
router.post(
  '/:id/execution-path',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = executionPathSchema.parse(req.body);
      const issueId = req.params.id;

      const { data: issue, error: fetchErr } = await supabaseAdmin
        .from('master_issues')
        .select('id, issue_code, status, verification_status, execution_path')
        .eq('id', issueId)
        .single();

      if (fetchErr || !issue) throw new AppError('Master issue not found', 404);
      if (!isIssueVerified(issue)) {
        throw new AppError('Complaint must be verified by a government official before choosing a resolution path.', 400);
      }

      const { data: updated, error } = await supabaseAdmin
        .from('master_issues')
        .update({
          execution_path: parsed.execution_path,
          execution_path_selected_by: req.profile.id,
          execution_path_selected_at: new Date().toISOString(),
        })
        .eq('id', issueId)
        .select('*')
        .single();

      if (error) throw error;

      await logAudit({
        user: req.profile,
        action: 'EXECUTION_PATH_SELECTED',
        entityType: 'master_issue',
        entityId: issueId,
        relatedIssueId: issueId,
        previousValue: { execution_path: issue.execution_path || null },
        newValue: { execution_path: parsed.execution_path },
      });

      return sendSuccess(res, 'Execution path saved', { issue: updated });
    } catch (err) {
      return next(err);
    }
  }
);

// Community Validation (Confirm or Flag without deleting or overriding engineering truth)
router.post('/:id/validate', authenticate, async (req, res, next) => {
  try {
    const parsed = validationVoteSchema.parse(req.body);
    const issueId = req.params.id;

    const { data: issue } = await supabaseAdmin
      .from('master_issues')
      .select('id, issue_code')
      .eq('id', issueId)
      .single();

    if (!issue) throw new AppError('Master issue not found', 404);

    // Prevent duplicate voting by same user
    const { data: existing } = await supabaseAdmin
      .from('community_validations')
      .select('id')
      .eq('master_issue_id', issueId)
      .eq('user_id', req.profile.id)
      .maybeSingle();

    if (existing) {
      throw new AppError('You have already submitted community validation for this issue.', 409);
    }

    const { data: vote, error } = await supabaseAdmin
      .from('community_validations')
      .insert({
        master_issue_id: issueId,
        user_id: req.profile.id,
        vote_type: parsed.vote_type,
        reason: parsed.reason || null,
      })
      .select('*')
      .single();

    if (error) throw error;

    // Recalculate evidence confidence and risk assessment
    const assessment = await assessMasterIssueRisk(issueId);

    await logAudit({
      user: req.profile,
      action: `COMMUNITY_VALIDATION_${parsed.vote_type.toUpperCase()}`,
      entityType: 'community_validation',
      entityId: vote.id,
      relatedIssueId: issueId,
      reason: parsed.reason || null,
    });

    return sendSuccess(res, 'Community validation recorded', { vote, assessment }, 201);
  } catch (err) {
    return next(err);
  }
});

export default router;
