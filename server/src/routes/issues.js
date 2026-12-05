import express from 'express';
import { authenticate, authorize, optionalAuth, requireSupabase, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import {
  validationVoteSchema,
  verifyComplaintSchema,
  executionPathSchema,
  proceedVerificationAssignSchema,
  requestAdditionalInfoAssignSchema,
} from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';
import {
  isIssueVerified,
  inspectActiveAssignments,
  evaluateDuplicateAssignment,
  checkAndHandleActiveAssignments,
  syncLinkedReportsStatus,
  notifyLinkedCitizens,
} from '../services/workflowGuards.js';
import {
  loadRecommendationsForIssue,
  withStaffAssignmentLock,
} from '../services/staffRecommendationService.js';
import { createAndDispatchNotification } from '../services/notificationService.js';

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
            team_leader:profiles!field_verification_requests_team_leader_id_fkey(
              id, full_name, email, phone, role, locality, account_status,
              department:departments(id, name, code)
            ),
            team:maintenance_teams!field_verification_requests_team_id_fkey(id, name, team_type, service_area, base_locality),
            inspection:inspections!field_verification_requests_inspection_id_fkey(*)
          `)
          .eq('master_issue_id', issue.id)
          .order('created_at', { ascending: false })
          .then(async (r) => {
            if (r.error && ['42703', 'PGRST200', 'PGRST204'].includes(r.error.code)) {
              return supabaseAdmin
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
                .order('created_at', { ascending: false });
            }
            return r;
          }),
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

      if (fetchErr && fetchErr.code !== 'PGRST116') {
        console.error(
          '[Issues][Verify] Master issue fetch failed:',
          JSON.stringify({
            correlationId: req.requestId || null,
            route: req.originalUrl,
            operation: 'SELECT master_issues (verify)',
            code: fetchErr.code || null,
            message: fetchErr.message || null,
            details: fetchErr.details || null,
            hint: fetchErr.hint || null,
          })
        );
        const appErr = new AppError(
          `Failed to load issue for verification (${fetchErr.code || 'DB_ERROR'}).`,
          ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(fetchErr.code) ? 503 : 500,
          { code: fetchErr.code || null },
          'SELECT master_issues (verify)'
        );
        appErr.pgDetails = fetchErr.details || null;
        appErr.hint = fetchErr.hint || null;
        throw appErr;
      }
      if (!issue) throw new AppError('Master issue not found', 404);

      if (parsed.decision === 'verify' && issue.status === 'community_verification') {
        const { data: confirmRows, error: confirmErr } = await supabaseAdmin
          .from('reports')
          .select('id, reporter_id')
          .eq('master_issue_id', issueId);
        if (confirmErr) {
          console.error(
            '[Issues][Verify] Linked confirmation lookup failed:',
            JSON.stringify({
              correlationId: req.requestId || null,
              route: req.originalUrl,
              operation: 'SELECT reports (distinct confirmations)',
              code: confirmErr.code || null,
              message: confirmErr.message || null,
              details: confirmErr.details || null,
              hint: confirmErr.hint || null,
            })
          );
          const appErr = new AppError(
            `Failed to verify citizen confirmations (${confirmErr.code || 'DB_ERROR'}).`,
            500,
            { code: confirmErr.code || null },
            'SELECT reports (distinct confirmations)'
          );
          appErr.pgDetails = confirmErr.details || null;
          appErr.hint = confirmErr.hint || null;
          throw appErr;
        }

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

      let usedVerifyFallback = false;
      let { data: updated, error: updErr } = await supabaseAdmin
        .from('master_issues')
        .update(issueUpdates)
        .eq('id', issueId)
        .select('*')
        .single();

      // Graceful fallback if migration 010 columns/constraints aren't applied yet (includes PostgREST PGRST204)
      if (updErr && ['23514', '42703', 'PGRST204'].includes(updErr.code)) {
        usedVerifyFallback = true;
        console.warn(
          '[Issues][Verify] Fallback update triggered:',
          JSON.stringify({
            correlationId: req.requestId || null,
            route: req.originalUrl,
            operation: 'UPDATE master_issues (verify)',
            issueId,
            decision: parsed.decision,
            code: updErr.code || null,
            message: updErr.message || null,
            details: updErr.details || null,
            hint: updErr.hint || null,
          })
        );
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

      if (updErr || !updated) {
        const errCode = updErr?.code || 'DB_ERROR';
        console.error(
          '[Issues][Verify] Master issue update failed:',
          JSON.stringify({
            correlationId: req.requestId || null,
            route: req.originalUrl,
            operation: 'UPDATE master_issues (verify)',
            issueId,
            decision: parsed.decision,
            code: errCode,
            message: updErr?.message || 'Updated row missing',
            details: updErr?.details || null,
            hint: updErr?.hint || null,
          })
        );
        const appErr = new AppError(
          `Could not update complaint verification status (${errCode}).`,
          errCode === '23514' ? 400 : ['42P01', 'PGRST205', '42703', 'PGRST204'].includes(errCode) ? 503 : 500,
          { code: errCode },
          'UPDATE master_issues (verify)'
        );
        appErr.pgDetails = updErr?.details || null;
        appErr.hint = updErr?.hint || null;
        throw appErr;
      }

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
        newValue: {
          status: updated.status,
          verification_status: updated.verification_status,
          verification_notes_persisted: !usedVerifyFallback,
        },
        reason: notes,
      });

      return sendSuccess(res, `Complaint ${parsed.decision} recorded`, {
        issue: updated,
        verification_notes_persisted: !usedVerifyFallback,
      });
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

      let { data: updated, error } = await supabaseAdmin
        .from('master_issues')
        .update({
          execution_path: parsed.execution_path,
          execution_path_selected_by: req.profile.id,
          execution_path_selected_at: new Date().toISOString(),
        })
        .eq('id', issueId)
        .select('*')
        .single();

      if (error && ['42703', 'PGRST204', '23514'].includes(error.code)) {
        console.warn('[Issues][ExecutionPath] Extended columns unavailable, continuing cleanly:', error.code);
        updated = { ...issue, execution_path: parsed.execution_path };
        error = null;
      }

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

// ============================================================================
// INTELLIGENT STAFF RECOMMENDATIONS & WORKFLOW A / B ASSIGNMENTS
// ============================================================================
router.get(
  '/:id/staff-recommendations',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const reqWorkers = req.query.required_workers ? Number(req.query.required_workers) : null;
      const result = await loadRecommendationsForIssue(req.params.id, {
        requiredWorkers: reqWorkers,
      });
      return sendSuccess(res, 'Intelligent staff recommendations retrieved', {
        issue_id: result.issue.id,
        issue_code: result.issue.issue_code,
        department: result.issue.department || null,
        jurisdiction: result.issue.jurisdiction || { name: result.issue.ward || result.issue.locality },
        workflow_a_team_leaders: result.workflow_a_team_leaders,
        workflow_b_field_engineers: result.workflow_b_field_engineers,
        schema_warnings: result.schema_warnings,
      });
    } catch (err) {
      return next(err);
    }
  }
);

function isMissingRpcError(err) {
  return ['42883', 'PGRST202', '42P01'].includes(err?.code);
}

async function cancelRepairRequestsIfAllowed(repairRequests, reassignmentReason) {
  if (!Array.isArray(repairRequests) || repairRequests.length === 0) return;
  await supabaseAdmin
    .from('repair_requests')
    .update({
      status: 'cancelled',
      quotation_review_notes: `Superseded: ${String(reassignmentReason || 'Staff reassignment').trim()}`,
    })
    .in('id', repairRequests.map((r) => r.id));
}

async function incrementProfileActiveAssignments(profileId) {
  if (!profileId) return;
  const { data: pRow } = await supabaseAdmin
    .from('profiles')
    .select('id, active_assignments_count')
    .eq('id', profileId)
    .maybeSingle();
  if (!pRow) return;
  await supabaseAdmin
    .from('profiles')
    .update({ active_assignments_count: Number(pRow.active_assignments_count || 0) + 1 })
    .eq('id', profileId);
}

// Workflow A: Proceed for Verification -> Assign eligible Team Leader (with worker capacity enforcement)
router.post(
  '/:id/proceed-verification',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = proceedVerificationAssignSchema.parse(req.body);
      const issueId = req.params.id;

      // Support saving report as pending assignment when no eligible staff exists
      if (parsed.save_pending) {
        const { data: issue, error: iErr } = await supabaseAdmin
          .from('master_issues')
          .select('id, issue_code, status')
          .eq('id', issueId)
          .single();
        if (iErr || !issue) throw new AppError('Master issue not found', 404);

        const nextStatus = issue.status === 'community_verification' ? 'community_verification' : 'awaiting_verification';
        const { error: pendErr } = await supabaseAdmin
          .from('master_issues')
          .update({
            status: nextStatus,
            verification_notes: `Pending staff assignment: ${parsed.reason}`,
          })
          .eq('id', issueId);
        if (pendErr && ['42703', 'PGRST204'].includes(pendErr.code)) {
          await supabaseAdmin
            .from('master_issues')
            .update({ status: nextStatus })
            .eq('id', issueId);
        }

        await logAudit({
          user: req.profile,
          action: 'VERIFICATION_SAVED_PENDING_STAFF',
          entityType: 'master_issue',
          entityId: issueId,
          relatedIssueId: issueId,
          reason: parsed.reason,
        });

        return sendSuccess(res, 'Saved report as pending team leader assignment', {
          saved_pending: true,
          status: nextStatus,
        });
      }

      if (!parsed.team_leader_id && !parsed.team_id) {
        throw new AppError('Select an eligible Team Leader or Team to proceed for verification.', 400);
      }

      const lockKeys = [
        `issue:${issueId}`,
        parsed.team_leader_id ? `leader:${parsed.team_leader_id}` : null,
        parsed.team_id ? `team:${parsed.team_id}` : null,
      ];

      const outcome = await withStaffAssignmentLock(lockKeys, async () => {
        const recs = await loadRecommendationsForIssue(issueId, {
          requiredWorkers: parsed.required_workers || null,
        });
        const issue = recs.issue;

        if (issue.status === 'community_verification') {
          const { data: confirmRows, error: cErr } = await supabaseAdmin
            .from('reports')
            .select('id, reporter_id')
            .eq('master_issue_id', issueId);
          if (cErr) throw cErr;
          const distinctCount = new Set(
            (confirmRows || []).map((r) => r?.reporter_id).filter(Boolean)
          ).size;
          if (distinctCount < 2) {
            throw new AppError(
              'Cannot proceed to verification assignment yet: at least 2 distinct citizen confirmations are required.',
              400
            );
          }
        }

        const workflowA = recs.workflow_a_team_leaders;
        const allCandidates = [...workflowA.eligible, ...workflowA.ineligible];
        const candidate = allCandidates.find(
          (c) =>
            (parsed.team_id ? c.team_id === parsed.team_id : true) &&
            (parsed.team_leader_id ? c.leader_id === parsed.team_leader_id : true)
        );

        if (!candidate) {
          throw new AppError('Selected team leader / maintenance team was not found.', 404);
        }

        if (!candidate.eligible) {
          const isCapacityOrWorkers = candidate.failure_reasons.some(
            (r) => r.includes('Insufficient workers') || r.includes('at capacity') || r.includes('availability')
          );
          throw new AppError(
            `Assignment blocked: ${candidate.failure_reasons.join('; ')}`,
            isCapacityOrWorkers ? 409 : 400
          );
        }

        const dupInspect = await inspectActiveAssignments(supabaseAdmin, issueId);
        const dupResult = evaluateDuplicateAssignment({
          ...dupInspect,
          allowReassignment: parsed.allow_reassignment,
          reassignmentReason: parsed.reassignment_reason,
        });

        const requiredWorkers = workflowA.required_workers;
        const assignedWorkerIds = candidate.eligible_workers
          .slice(0, requiredWorkers)
          .map((w) => w.id)
          .filter(Boolean);

        const recommendationSnapshot = {
          score: candidate.recommendation_score,
          is_recommended: candidate.is_recommended,
          reasons: candidate.recommendation_reasons,
          available_workers: candidate.available_workers,
          required_workers: requiredWorkers,
        };

        let reqRow = null;
        let usedAtomicRpc = false;

        if (typeof supabaseAdmin.rpc === 'function') {
          const { data: rpcData, error: rpcErr } = await supabaseAdmin.rpc(
            'assign_team_leader_verification_atomic',
            {
              p_master_issue_id: issueId,
              p_requested_by: req.profile.id,
              p_team_id: candidate.team_id,
              p_team_leader_id: candidate.leader_id,
              p_required_workers: requiredWorkers,
              p_assigned_worker_ids: assignedWorkerIds,
              p_reason: parsed.reason,
              p_instructions: parsed.instructions || null,
              p_deadline: parsed.deadline || null,
              p_allow_reassignment: Boolean(parsed.allow_reassignment),
              p_reassignment_reason: parsed.reassignment_reason || null,
              p_recommendation_snapshot: recommendationSnapshot,
            }
          );

          if (rpcErr) {
            if (!isMissingRpcError(rpcErr)) throw rpcErr;
          } else {
            const rpcRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
            if (!rpcRow?.allowed) {
              throw new AppError(`Assignment blocked: ${rpcRow?.reason || 'Capacity limit reached.'}`, 409);
            }
            if (parsed.allow_reassignment) {
              await cancelRepairRequestsIfAllowed(dupInspect.activeRepairRequests, parsed.reassignment_reason);
            }
            const { data: fetchedReq, error: fetchReqErr } = await supabaseAdmin
              .from('field_verification_requests')
              .select('*')
              .eq('id', rpcRow.request_id)
              .single();
            if (fetchReqErr) throw fetchReqErr;
            reqRow = fetchedReq;
            usedAtomicRpc = true;
          }
        }

        if (!usedAtomicRpc) {
          await checkAndHandleActiveAssignments({
            db: supabaseAdmin,
            masterIssueId: issueId,
            allowReassignment: parsed.allow_reassignment,
            reassignmentReason: parsed.reassignment_reason,
          });

          const now = new Date().toISOString();
          const insertPayload = {
            master_issue_id: issueId,
            requested_by: req.profile.id,
            engineer_id: null,
            assignment_kind: 'verification',
            team_id: candidate.team_id,
            team_leader_id: candidate.leader_id,
            required_workers: requiredWorkers,
            assigned_worker_ids: assignedWorkerIds,
            reason: parsed.reason,
            instructions: parsed.instructions || null,
            deadline: parsed.deadline || null,
            status: 'assigned',
            recommendation_snapshot: recommendationSnapshot,
            capacity_reserved: true,
            capacity_released_at: null,
          };

          const { data: insertedReq, error: insErr } = await supabaseAdmin
            .from('field_verification_requests')
            .insert(insertPayload)
            .select('*')
            .single();

          if (insErr && ['42703', 'PGRST204', '23502', '42P01', 'PGRST205'].includes(insErr.code)) {
            throw new AppError(
              'Database schema requires pending staff-verification migrations (003/009/014) to store Team Leader verification assignments, or use Save as Pending Assignment.',
              503,
              { code: insErr.code },
              'INSERT field_verification_requests'
            );
          }
          if (insErr) throw insErr;
          if (!insertedReq?.id) {
            throw new AppError('Team Leader assignment was not persisted.', 500, null, 'INSERT field_verification_requests');
          }
          reqRow = insertedReq;

          // Commit reserved workers, leader active assignment counter, and team active jobs counter
          if (assignedWorkerIds.length > 0) {
            await supabaseAdmin
              .from('team_members')
              .update({ status: 'committed' })
              .eq('team_id', candidate.team_id)
              .in('user_id', assignedWorkerIds);
          }
          await incrementProfileActiveAssignments(candidate.leader_id);

          const { data: teamRow } = await supabaseAdmin
            .from('maintenance_teams')
            .select('active_jobs_count')
            .eq('id', candidate.team_id)
            .maybeSingle();
          await supabaseAdmin
            .from('maintenance_teams')
            .update({ active_jobs_count: Number(teamRow?.active_jobs_count || 0) + 1 })
            .eq('id', candidate.team_id);

          const { error: updErr } = await supabaseAdmin
            .from('master_issues')
            .update({
              status: 'inspection_assigned',
              verified_by: issue.verified_by || req.profile.id,
              verified_at: issue.verified_at || now,
            })
            .eq('id', issueId);
          if (updErr && ['23514', '42703', 'PGRST204'].includes(updErr.code)) {
            await supabaseAdmin
              .from('master_issues')
              .update({ status: 'awaiting_verification' })
              .eq('id', issueId);
          }
        }
        if (!reqRow?.id) {
          throw new AppError('Team Leader verification assignment was not persisted.', 500, null, 'INSERT field_verification_requests');
        }
        await syncLinkedReportsStatus(supabaseAdmin, issueId, { status: 'inspection_assigned' });

        // Notify Team Leader + assigned workers + linked citizens
        await createAndDispatchNotification(supabaseAdmin, {
          user_id: candidate.leader_id,
          title: `Verification Assigned (${issue.issue_code})`,
          message: `You are assigned as Team Leader (${candidate.team_name}, ${requiredWorkers} workers required) for ${issue.title}.`,
          type: 'verification',
          related_issue_id: issueId,
          metadata: { action_url: '/worker', assignment_id: reqRow.id, assignment_kind: 'verification' },
        });

        for (const wid of assignedWorkerIds) {
          if (wid === candidate.leader_id) continue;
          await createAndDispatchNotification(supabaseAdmin, {
            user_id: wid,
            title: `Verification Task Crew (${issue.issue_code})`,
            message: `Team Leader ${candidate.leader_name} selected you for site verification at ${issue.locality || 'Mangalore'}.`,
            type: 'verification',
            related_issue_id: issueId,
            metadata: { action_url: '/worker', assignment_id: reqRow.id },
          });
        }

        await notifyLinkedCitizens(supabaseAdmin, issueId, {
          title: `Verification Team Assigned (${issue.issue_code})`,
          message: `Team Leader ${candidate.leader_name} (${candidate.team_name}) has been assigned to verify your reported issue.`,
          type: 'verification',
        });

        await logAudit({
          user: req.profile,
          action: dupResult.hasConflicts ? 'STAFF_VERIFICATION_REASSIGNED' : 'STAFF_ASSIGNED_VERIFICATION',
          entityType: 'field_verification_request',
          entityId: reqRow.id,
          relatedIssueId: issueId,
          newValue: {
            assignment_kind: 'verification',
            team_id: candidate.team_id,
            team_name: candidate.team_name,
            team_leader_id: candidate.leader_id,
            team_leader_name: candidate.leader_name,
            required_workers: requiredWorkers,
            available_workers: candidate.available_workers,
            assigned_worker_ids: assignedWorkerIds,
            superseded: dupResult.conflicts,
          },
          reason: parsed.reassignment_reason || parsed.reason,
        });

        return { request: reqRow, candidate };
      });

      return sendSuccess(
        res,
        `Team Leader ${outcome.candidate.leader_name} (${outcome.candidate.team_name}) assigned for verification`,
        outcome,
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Workflow B: Request Additional Information -> Assign eligible Field Engineer
router.post(
  '/:id/request-additional-info',
  authenticate,
  authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER),
  async (req, res, next) => {
    try {
      const parsed = requestAdditionalInfoAssignSchema.parse(req.body);
      const issueId = req.params.id;

      if (parsed.save_pending) {
        const { data: issue } = await supabaseAdmin
          .from('master_issues')
          .select('id, issue_code')
          .eq('id', issueId)
          .single();
        if (!issue) throw new AppError('Master issue not found', 404);

        const { error: pendInfoErr } = await supabaseAdmin
          .from('master_issues')
          .update({
            status: 'awaiting_verification',
            verification_notes: `Pending Field Engineer (Additional Info): ${parsed.requested_info_details}`,
          })
          .eq('id', issueId);
        if (pendInfoErr && ['42703', 'PGRST204'].includes(pendInfoErr.code)) {
          await supabaseAdmin
            .from('master_issues')
            .update({ status: 'awaiting_verification' })
            .eq('id', issueId);
        }

        await logAudit({
          user: req.profile,
          action: 'ADDITIONAL_INFO_SAVED_PENDING_ENGINEER',
          entityType: 'master_issue',
          entityId: issueId,
          relatedIssueId: issueId,
          reason: parsed.requested_info_details,
        });

        return sendSuccess(res, 'Saved report as pending field engineer assignment', {
          saved_pending: true,
        });
      }

      if (!parsed.engineer_id) {
        throw new AppError('Select an eligible Field Engineer to investigate additional information.', 400);
      }

      const outcome = await withStaffAssignmentLock([`issue:${issueId}`, `eng:${parsed.engineer_id}`], async () => {
        const recs = await loadRecommendationsForIssue(issueId);
        const issue = recs.issue;
        const workflowB = recs.workflow_b_field_engineers;
        const candidate = [...workflowB.eligible, ...workflowB.ineligible].find(
          (c) => c.engineer_id === parsed.engineer_id
        );

        if (!candidate) {
          throw new AppError('Selected field engineer profile was not found.', 404);
        }
        if (!candidate.eligible) {
          const isCap = candidate.failure_reasons.some(
            (r) => r.includes('capacity') || r.includes('Availability')
          );
          throw new AppError(
            `Assignment blocked: ${candidate.failure_reasons.join('; ')}`,
            isCap ? 409 : 400
          );
        }

        const dupInspect = await inspectActiveAssignments(supabaseAdmin, issueId);
        const dupResult = evaluateDuplicateAssignment({
          ...dupInspect,
          allowReassignment: parsed.allow_reassignment,
          reassignmentReason: parsed.reassignment_reason,
        });

        const recommendationSnapshot = {
          score: candidate.recommendation_score,
          is_recommended: candidate.is_recommended,
          reasons: candidate.recommendation_reasons,
        };

        let reqRow = null;
        let usedAtomicRpc = false;

        if (typeof supabaseAdmin.rpc === 'function') {
          const { data: rpcData, error: rpcErr } = await supabaseAdmin.rpc(
            'assign_field_engineer_info_atomic',
            {
              p_master_issue_id: issueId,
              p_requested_by: req.profile.id,
              p_engineer_id: candidate.engineer_id,
              p_requested_info_details: parsed.requested_info_details,
              p_instructions: parsed.instructions || parsed.requested_info_details,
              p_deadline: parsed.deadline || null,
              p_allow_reassignment: Boolean(parsed.allow_reassignment),
              p_reassignment_reason: parsed.reassignment_reason || null,
              p_recommendation_snapshot: recommendationSnapshot,
            }
          );

          if (rpcErr) {
            if (!isMissingRpcError(rpcErr)) throw rpcErr;
          } else {
            const rpcRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
            if (!rpcRow?.allowed) {
              throw new AppError(`Assignment blocked: ${rpcRow?.reason || 'Engineer at capacity.'}`, 409);
            }
            if (parsed.allow_reassignment) {
              await cancelRepairRequestsIfAllowed(dupInspect.activeRepairRequests, parsed.reassignment_reason);
            }
            const { data: fetchedReq, error: fetchReqErr } = await supabaseAdmin
              .from('field_verification_requests')
              .select('*')
              .eq('id', rpcRow.request_id)
              .single();
            if (fetchReqErr) throw fetchReqErr;
            reqRow = fetchedReq;
            usedAtomicRpc = true;
          }
        }

        if (!usedAtomicRpc) {
          await checkAndHandleActiveAssignments({
            db: supabaseAdmin,
            masterIssueId: issueId,
            allowReassignment: parsed.allow_reassignment,
            reassignmentReason: parsed.reassignment_reason,
          });

          const insertPayload = {
            master_issue_id: issueId,
            requested_by: req.profile.id,
            engineer_id: candidate.engineer_id,
            assignment_kind: 'additional_info',
            requested_info_details: parsed.requested_info_details,
            reason: parsed.requested_info_details,
            instructions: parsed.instructions || parsed.requested_info_details,
            deadline: parsed.deadline || null,
            status: 'assigned',
            recommendation_snapshot: recommendationSnapshot,
            capacity_reserved: true,
            capacity_released_at: null,
          };

          let { data: insertedReq, error: insErr } = await supabaseAdmin
            .from('field_verification_requests')
            .insert(insertPayload)
            .select('*')
            .single();

          // Fallback if migration 014 columns (assignment_kind, requested_info_details, capacity_reserved) aren't applied yet
          if (insErr && ['42703', 'PGRST204'].includes(insErr.code)) {
            const retry = await supabaseAdmin
              .from('field_verification_requests')
              .insert({
                master_issue_id: issueId,
                requested_by: req.profile.id,
                engineer_id: candidate.engineer_id,
                reason: `[Additional Info Required] ${parsed.requested_info_details}`,
                instructions: parsed.instructions || parsed.requested_info_details,
                deadline: parsed.deadline || null,
                status: 'assigned',
              })
              .select('*')
              .single();
            insertedReq = retry.data;
            insErr = retry.error;
          }
          if (insErr && ['42P01', 'PGRST205'].includes(insErr.code)) {
            throw new AppError(
              'Field verification requests table is not yet initialized in Supabase (apply migrations 003, 009, 014). Use Save as Pending Assignment in the meantime.',
              503,
              { code: insErr.code },
              'INSERT field_verification_requests'
            );
          }
          if (insErr) throw insErr;
          if (!insertedReq?.id) {
            throw new AppError('Field Engineer assignment was not persisted.', 500, null, 'INSERT field_verification_requests');
          }
          reqRow = insertedReq;

          await incrementProfileActiveAssignments(candidate.engineer_id);

          const { error: miInfoErr } = await supabaseAdmin
            .from('master_issues')
            .update({
              status: 'awaiting_verification',
              verification_notes: `Additional information requested via Field Engineer (${candidate.full_name}): ${parsed.requested_info_details}`,
            })
            .eq('id', issueId);
          if (miInfoErr && ['42703', 'PGRST204'].includes(miInfoErr.code)) {
            await supabaseAdmin
              .from('master_issues')
              .update({ status: 'awaiting_verification' })
              .eq('id', issueId);
          }
        }
        await syncLinkedReportsStatus(supabaseAdmin, issueId, { status: 'awaiting_verification' });

        await createAndDispatchNotification(supabaseAdmin, {
          user_id: candidate.engineer_id,
          title: `Additional Info Investigation (${issue.issue_code})`,
          message: `Requested info: ${parsed.requested_info_details}`,
          type: 'verification',
          related_issue_id: issueId,
          metadata: { action_url: '/engineer', assignment_id: reqRow.id, assignment_kind: 'additional_info' },
        });

        await notifyLinkedCitizens(supabaseAdmin, issueId, {
          title: `Additional Site Review Requested (${issue.issue_code})`,
          message: `Field Engineer ${candidate.full_name} has been assigned to investigate additional details for your report.`,
          type: 'verification',
        });

        await logAudit({
          user: req.profile,
          action: dupResult.hasConflicts ? 'ADDITIONAL_INFO_REASSIGNED' : 'STAFF_ASSIGNED_ADDITIONAL_INFO',
          entityType: 'field_verification_request',
          entityId: reqRow.id,
          relatedIssueId: issueId,
          newValue: {
            assignment_kind: 'additional_info',
            engineer_id: candidate.engineer_id,
            engineer_name: candidate.full_name,
            requested_info_details: parsed.requested_info_details,
            superseded: dupResult.conflicts,
          },
          reason: parsed.reassignment_reason || parsed.requested_info_details,
        });

        return { request: reqRow, candidate };
      });

      return sendSuccess(
        res,
        `Field Engineer ${outcome.candidate.full_name} assigned for additional information investigation`,
        outcome,
        201
      );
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
