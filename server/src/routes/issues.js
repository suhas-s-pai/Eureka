import express from 'express';
import { authenticate, optionalAuth, requireSupabase, OFFICIAL_ROLES } from '../middleware/auth.js';
import { supabaseAdmin, createUserClient } from '../config/supabase.js';
import { validationVoteSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';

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
    } else if (include_pending_community !== 'true') {
      // Exclude unverified community-verification reports from normal verified/incoming queues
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
      } else if (include_pending_community !== 'true') {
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

    return sendSuccess(res, 'Master issues retrieved', {
      issues: data,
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

// Full master issue detail
router.get('/:id', requireSupabase, optionalAuth, async (req, res, next) => {
  try {
    const { data: issue, error } = await supabaseAdmin
      .from('master_issues')
      .select(`
        *,
        category:issue_categories(*),
        department:departments(*),
        jurisdiction:jurisdictions(*),
        media:report_media(id, public_url, file_name, media_type, created_at),
        risk_assessments:risk_assessments(*),
        inspections:inspections(*),
        work_orders:work_orders(*),
        validations:community_validations(id, vote_type, reason, created_at)
      `)
      .eq('id', req.params.id)
      .single();

    if (error || !issue) throw new AppError('Master issue not found', 404);

    // Only officials see linked individual reports & AI evidence analysis internals
    const isOfficial = req.profile && OFFICIAL_ROLES.includes(req.profile.role);
    let linkedReports = [];
    let evidenceAnalysis = [];

    if (isOfficial) {
      const { data: rpts } = await supabaseAdmin
        .from('issue_reports')
        .select('*, report:reports(id, report_code, reporter_role, description, severity_observation, is_accident_prone, gps_accuracy_meters, location_captured_at, address, created_at)')
        .eq('master_issue_id', issue.id);
      linkedReports = rpts || [];

      const { data: ev } = await supabaseAdmin
        .from('evidence_analysis')
        .select('*')
        .eq('master_issue_id', issue.id)
        .order('analyzed_at', { ascending: false });
      evidenceAnalysis = ev || [];
    }

    return sendSuccess(res, 'Master issue details retrieved', {
      issue,
      linked_reports: linkedReports,
      evidence_analysis: evidenceAnalysis,
    });
  } catch (err) {
    return next(err);
  }
});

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
