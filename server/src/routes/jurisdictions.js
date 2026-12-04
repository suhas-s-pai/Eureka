import express from 'express';
import { authenticate, authorize, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { logAudit } from '../services/auditService.js';
import {
  suggestResponsibleAuthority,
  loadRoutingContext,
  persistRoutingRecord,
} from '../services/jurisdictionRoutingService.js';
import {
  departmentUpsertSchema,
  jurisdictionUpsertSchema,
  highwayUpsertSchema,
  boundaryUploadSchema,
  routeSuggestSchema,
  routingOverrideSchema,
} from '../validators/schemas.js';

const router = express.Router();

const ADMIN = authorize(ROLES.GOVERNMENT_ADMIN);
const OFFICIALS = authorize(...OFFICIAL_ROLES);
const ROUTERS = authorize(ROLES.GOVERNMENT_ADMIN, ROLES.DEPARTMENT_OFFICER);

function extractGeometry(geojson) {
  if (!geojson || typeof geojson !== 'object') return null;
  if (geojson.type === 'FeatureCollection') {
    return geojson.features?.[0]?.geometry || null;
  }
  if (geojson.type === 'Feature') return geojson.geometry || null;
  return geojson;
}

function issueStats(issues = []) {
  const pending = ['report_submitted', 'under_analysis', 'awaiting_verification', 'verified', 'prioritised', 'awaiting_approval'];
  const progress = ['work_order_created', 'assigned', 'in_progress', 'repair_completed', 'awaiting_repair_verification'];
  return {
    total: issues.length,
    pending: issues.filter((i) => pending.includes(i.status)).length,
    in_progress: issues.filter((i) => progress.includes(i.status)).length,
    resolved: issues.filter((i) => i.status === 'resolved').length,
    high_priority_unresolved: issues.filter(
      (i) => i.status !== 'resolved' && (i.is_emergency || ['emergency', 'critical', 'high'].includes(i.priority_level))
    ).length,
  };
}

router.get('/overview', authenticate, OFFICIALS, async (req, res, next) => {
  try {
    const [{ data: departments }, { data: jurisdictions }, { data: highways }, { data: issues }, { data: routes }] =
      await Promise.all([
        supabaseAdmin.from('departments').select('*').order('name'),
        supabaseAdmin.from('jurisdictions').select('*').order('code'),
        supabaseAdmin.from('highway_corridors').select('*, department:departments(id, name, code)').order('highway_number'),
        supabaseAdmin
          .from('master_issues')
          .select(
            'id, issue_code, title, status, priority_level, is_emergency, department_id, jurisdiction_id, highway_corridor_id, latitude, longitude, locality, ward, routing_confidence, routing_requires_review, category:issue_categories(id, name, slug)'
          ),
        supabaseAdmin.from('routing_records').select('*').order('created_at', { ascending: false }).limit(40),
      ]);

    const issueList = issues || [];
    const byJurisdiction = {};
    const byDepartment = {};
    const byHighway = {};

    for (const issue of issueList) {
      const jid = issue.jurisdiction_id || '_none';
      const did = issue.department_id || '_none';
      const hid = issue.highway_corridor_id || '_none';
      if (!byJurisdiction[jid]) byJurisdiction[jid] = [];
      if (!byDepartment[did]) byDepartment[did] = [];
      if (!byHighway[hid]) byHighway[hid] = [];
      byJurisdiction[jid].push(issue);
      byDepartment[did].push(issue);
      if (issue.highway_corridor_id) byHighway[hid].push(issue);
    }

    const wards = (jurisdictions || []).map((j) => ({
      ...j,
      complaint_stats: issueStats(byJurisdiction[j.id] || []),
    }));

    return sendSuccess(res, 'Jurisdiction module overview retrieved', {
      departments: (departments || []).map((d) => ({
        ...d,
        complaint_stats: issueStats(byDepartment[d.id] || []),
      })),
      jurisdictions: wards,
      highways: (highways || []).map((h) => ({
        ...h,
        complaint_stats: issueStats(byHighway[h.id] || []),
      })),
      issues: issueList,
      routing_records: routes || [],
      disclaimer:
        'Ward polygons and highway alignments are demonstration approximations until official MCC / PWD / NHAI GIS is imported. PVS full form and gazette jurisdiction remain unverified.',
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/highways/list', authenticate, OFFICIALS, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('highway_corridors')
      .select('*, department:departments(id, name, code)')
      .order('highway_number');
    if (error) throw error;
    return sendSuccess(res, 'Highway corridors retrieved', { highways: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.post('/highways', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = highwayUpsertSchema.parse(req.body);
    const geom = extractGeometry(parsed.alignment_geojson);
    if (!geom || !['LineString', 'MultiLineString'].includes(geom.type)) {
      throw new AppError('Highway alignment must be a GeoJSON LineString.', 400);
    }
    const { data, error } = await supabaseAdmin
      .from('highway_corridors')
      .insert({ ...parsed, alignment_geojson: geom, contact_email: parsed.contact_email || null })
      .select('*')
      .single();
    if (error) throw error;
    await logAudit({
      user: req.profile,
      action: 'HIGHWAY_CORRIDOR_CREATED',
      entityType: 'highway_corridor',
      entityId: data.id,
      newValue: { corridor_code: data.corridor_code },
    });
    return sendSuccess(res, 'Highway corridor created', { highway: data }, 201);
  } catch (err) {
    return next(err);
  }
});

router.patch('/highways/:id', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = highwayUpsertSchema.partial().parse(req.body);
    const updates = { ...parsed, updated_at: new Date().toISOString() };
    if (parsed.alignment_geojson) {
      const geom = extractGeometry(parsed.alignment_geojson);
      if (!geom || !['LineString', 'MultiLineString'].includes(geom.type)) {
        throw new AppError('Highway alignment must be a GeoJSON LineString.', 400);
      }
      updates.alignment_geojson = geom;
    }
    const { data, error } = await supabaseAdmin
      .from('highway_corridors')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) throw error;
    await logAudit({
      user: req.profile,
      action: 'HIGHWAY_CORRIDOR_UPDATED',
      entityType: 'highway_corridor',
      entityId: data.id,
      newValue: parsed,
    });
    return sendSuccess(res, 'Highway corridor updated', { highway: data });
  } catch (err) {
    return next(err);
  }
});

router.post('/route', authenticate, async (req, res, next) => {
  try {
    const parsed = routeSuggestSchema.parse(req.body);
    const ctx = await loadRoutingContext(supabaseAdmin);
    let category = null;
    if (parsed.category_id) {
      const { data } = await supabaseAdmin.from('issue_categories').select('*').eq('id', parsed.category_id).maybeSingle();
      category = data;
    }
    const suggestion = suggestResponsibleAuthority({
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      category,
      ...ctx,
    });
    return sendSuccess(res, 'Responsible authority suggested', { suggestion });
  } catch (err) {
    return next(err);
  }
});

router.get('/routing-records', authenticate, OFFICIALS, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('routing_records')
      .select(
        `*,
        department:departments!routing_records_assigned_department_id_fkey(id, name, code),
        jurisdiction:jurisdictions!routing_records_assigned_jurisdiction_id_fkey(id, name, code),
        highway:highway_corridors!routing_records_assigned_highway_id_fkey(id, corridor_code, highway_number)`
      )
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) {
      const { data: fallback, error: fbErr } = await supabaseAdmin
        .from('routing_records')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (fbErr) throw fbErr;
      return sendSuccess(res, 'Routing records retrieved', { records: fallback || [] });
    }
    return sendSuccess(res, 'Routing records retrieved', { records: data || [] });
  } catch (err) {
    return next(err);
  }
});

router.post('/issues/:issueId/override', authenticate, ROUTERS, async (req, res, next) => {
  try {
    const parsed = routingOverrideSchema.parse(req.body);
    const { data: issue, error } = await supabaseAdmin
      .from('master_issues')
      .select('*')
      .eq('id', req.params.issueId)
      .single();
    if (error || !issue) throw new AppError('Master issue not found', 404);

    const { data: updated, error: upErr } = await supabaseAdmin
      .from('master_issues')
      .update({
        department_id: parsed.department_id,
        jurisdiction_id: parsed.jurisdiction_id || issue.jurisdiction_id,
        highway_corridor_id: parsed.highway_corridor_id || null,
        routing_notes: parsed.reason,
        routing_requires_review: false,
        updated_at: new Date().toISOString(),
      })
      .eq('id', issue.id)
      .select('*')
      .single();
    if (upErr) throw upErr;

    await supabaseAdmin.from('routing_records').insert({
      master_issue_id: issue.id,
      category_id: issue.category_id,
      latitude: issue.latitude,
      longitude: issue.longitude,
      suggested_department_id: issue.department_id,
      suggested_jurisdiction_id: issue.jurisdiction_id,
      suggested_highway_id: issue.highway_corridor_id,
      assigned_department_id: parsed.department_id,
      assigned_jurisdiction_id: parsed.jurisdiction_id || issue.jurisdiction_id,
      assigned_highway_id: parsed.highway_corridor_id || null,
      confidence: issue.routing_confidence || 0,
      requires_review: false,
      was_overridden: true,
      override_reason: parsed.reason,
      overridden_by: req.profile.id,
      reasons: ['Manual ownership correction by authorised official.'],
    });

    await logAudit({
      user: req.profile,
      action: 'JURISDICTION_ROUTING_OVERRIDDEN',
      entityType: 'master_issue',
      entityId: issue.id,
      relatedIssueId: issue.id,
      previousValue: { department_id: issue.department_id, jurisdiction_id: issue.jurisdiction_id },
      newValue: { department_id: parsed.department_id, jurisdiction_id: parsed.jurisdiction_id },
      reason: parsed.reason,
    });

    return sendSuccess(res, 'Routing assignment corrected', { issue: updated });
  } catch (err) {
    return next(err);
  }
});

router.post('/departments', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = departmentUpsertSchema.parse(req.body);
    const payload = { ...parsed, contact_email: parsed.contact_email || null };
    const { data, error } = await supabaseAdmin.from('departments').insert(payload).select('*').single();
    if (error) throw error;
    await logAudit({
      user: req.profile,
      action: 'DEPARTMENT_CREATED',
      entityType: 'department',
      entityId: data.id,
      newValue: { name: data.name, code: data.code },
    });
    return sendSuccess(res, 'Department created', { department: data }, 201);
  } catch (err) {
    return next(err);
  }
});

router.patch('/departments/:id', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = departmentUpsertSchema.partial().parse(req.body);
    const { data, error } = await supabaseAdmin
      .from('departments')
      .update({ ...parsed, contact_email: parsed.contact_email || undefined })
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) throw error;
    await logAudit({
      user: req.profile,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'department',
      entityId: data.id,
      newValue: parsed,
    });
    return sendSuccess(res, 'Department updated', { department: data });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = jurisdictionUpsertSchema.parse(req.body);
    const { data, error } = await supabaseAdmin.from('jurisdictions').insert(parsed).select('*').single();
    if (error) throw error;
    if (parsed.boundary_geojson) {
      await supabaseAdmin.from('jurisdiction_boundary_versions').insert({
        jurisdiction_id: data.id,
        version: 1,
        geojson: parsed.boundary_geojson,
        data_source: parsed.data_source || 'manual_entry',
        change_note: 'Initial boundary',
        changed_by: req.profile.id,
      });
    }
    await logAudit({
      user: req.profile,
      action: 'JURISDICTION_CREATED',
      entityType: 'jurisdiction',
      entityId: data.id,
      newValue: { name: data.name, code: data.code },
    });
    return sendSuccess(res, 'Jurisdiction created', { jurisdiction: data }, 201);
  } catch (err) {
    return next(err);
  }
});

router.patch('/:id', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = jurisdictionUpsertSchema.partial().parse(req.body);
    const { data: existing } = await supabaseAdmin.from('jurisdictions').select('*').eq('id', req.params.id).single();
    if (!existing) throw new AppError('Jurisdiction not found', 404);
    const updates = { ...parsed, updated_at: new Date().toISOString() };
    if (parsed.boundary_geojson) {
      updates.boundary_version = (existing.boundary_version || 1) + 1;
    }
    const { data, error } = await supabaseAdmin
      .from('jurisdictions')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) throw error;
    if (parsed.boundary_geojson) {
      await supabaseAdmin.from('jurisdiction_boundary_versions').insert({
        jurisdiction_id: data.id,
        version: data.boundary_version,
        geojson: parsed.boundary_geojson,
        data_source: parsed.data_source || existing.data_source,
        change_note: 'Boundary updated',
        changed_by: req.profile.id,
      });
    }
    await logAudit({
      user: req.profile,
      action: 'JURISDICTION_UPDATED',
      entityType: 'jurisdiction',
      entityId: data.id,
      previousValue: { name: existing.name, is_active: existing.is_active },
      newValue: parsed,
    });
    return sendSuccess(res, 'Jurisdiction updated', { jurisdiction: data });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/boundary', authenticate, ADMIN, async (req, res, next) => {
  try {
    const parsed = boundaryUploadSchema.parse(req.body);
    const geometry = extractGeometry(parsed.geojson);
    if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type)) {
      throw new AppError('Upload GeoJSON Polygon or MultiPolygon (convert Shapefile to GeoJSON first).', 400);
    }
    const { data: existing } = await supabaseAdmin.from('jurisdictions').select('*').eq('id', req.params.id).single();
    if (!existing) throw new AppError('Jurisdiction not found', 404);
    const version = (existing.boundary_version || 1) + 1;
    const { data, error } = await supabaseAdmin
      .from('jurisdictions')
      .update({
        boundary_geojson: geometry,
        boundary_version: version,
        data_source: parsed.data_source,
        approval_status: 'pending_review',
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) throw error;
    await supabaseAdmin.from('jurisdiction_boundary_versions').insert({
      jurisdiction_id: data.id,
      version,
      geojson: geometry,
      data_source: parsed.data_source,
      change_note: parsed.change_note || 'GeoJSON import',
      changed_by: req.profile.id,
    });
    await logAudit({
      user: req.profile,
      action: 'JURISDICTION_BOUNDARY_UPLOADED',
      entityType: 'jurisdiction',
      entityId: data.id,
      reason: parsed.change_note || parsed.data_source,
    });
    return sendSuccess(res, 'Boundary uploaded and queued for review', { jurisdiction: data });
  } catch (err) {
    return next(err);
  }
});

router.post('/:id/approve', authenticate, ADMIN, async (req, res, next) => {
  try {
    const { data: existing } = await supabaseAdmin.from('jurisdictions').select('*').eq('id', req.params.id).single();
    if (!existing) throw new AppError('Jurisdiction not found', 404);
    const { data, error } = await supabaseAdmin
      .from('jurisdictions')
      .update({
        approval_status: 'approved',
        approved_by: req.profile.id,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) throw error;
    await logAudit({
      user: req.profile,
      action: 'JURISDICTION_CHANGE_APPROVED',
      entityType: 'jurisdiction',
      entityId: data.id,
    });
    return sendSuccess(res, 'Jurisdiction change approved', { jurisdiction: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/versions', authenticate, OFFICIALS, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('jurisdiction_boundary_versions')
      .select('*')
      .eq('jurisdiction_id', req.params.id)
      .order('version', { ascending: false });
    if (error) throw error;
    return sendSuccess(res, 'Boundary versions retrieved', { versions: data || [] });
  } catch (err) {
    return next(err);
  }
});

export { persistRoutingRecord, loadRoutingContext, suggestResponsibleAuthority };

export default router;
