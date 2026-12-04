import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { createReportSchema } from '../validators/schemas.js';
import { sendSuccess, AppError } from '../utils/apiResponse.js';
import { detectDuplicateMasterIssue } from '../services/duplicateDetectionService.js';
import { analyzeEvidence } from '../services/aiEvidenceService.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';
import { findAndNotifyNearbyCitizens } from '../services/communityVerificationService.js';
import { resolveInfrastructureCategory } from '../services/categoryService.js';
import { haversineDistanceMeters } from '../utils/geo.js';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new AppError('Only JPEG, PNG, and WEBP images are allowed.', 400));
    }
  },
});

router.post('/', authenticate, upload.array('images', 5), async (req, res, next) => {
  try {
    console.info('[Reports] POST /api/reports received category_id:', req.body?.category_id);
    const parsed = createReportSchema.parse(req.body);
    console.info('[Reports] Request schema validation succeeded:', {
      category_id: parsed.category_id,
    });
    const files = req.files || [];

    // 1. Lookup and validate category by UUID, canonical slug, or display label
    const db = req.dbClient || supabaseAdmin;
    console.info('[Reports] Calling resolveInfrastructureCategory...');
    const category = await resolveInfrastructureCategory({
      db,
      accessToken: req.accessToken,
      rawCategoryId: parsed.category_id,
    });

    if (!category) {
      throw new AppError('Invalid infrastructure category selected.', 400);
    }

    // 2. Match nearest jurisdiction in Mangalore
    const { data: jurisdictions } = await supabaseAdmin.from('jurisdictions').select('*');
    let matchedJurisdiction = null;
    if (jurisdictions?.length) {
      let minDist = Infinity;
      for (const j of jurisdictions) {
        const d = haversineDistanceMeters(parsed.latitude, parsed.longitude, j.center_lat, j.center_lng);
        if (d < minDist) {
          minDist = d;
          matchedJurisdiction = j;
        }
      }
    }

    // 3. Duplicate Detection against existing open Master Issues
    const duplicateMatch = await detectDuplicateMasterIssue({
      categoryId: category.id,
      categorySlug: category.slug,
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      description: parsed.description,
    });

    let masterIssueId;
    let targetMasterIssue = null;
    let isNewMasterIssue = false;
    const nowIso = new Date().toISOString();

    if (duplicateMatch) {
      masterIssueId = duplicateMatch.masterIssue.id;
      const { data: updatedIssue } = await supabaseAdmin
        .from('master_issues')
        .update({
          report_count: (duplicateMatch.masterIssue.report_count || 1) + 1,
          last_reported_at: nowIso,
        })
        .eq('id', masterIssueId)
        .select('*')
        .single();
      targetMasterIssue = updatedIssue || duplicateMatch.masterIssue;
    } else {
      isNewMasterIssue = true;
      const titlePrefix = parsed.locality || matchedJurisdiction?.name || 'Mangalore';
      const shortTitle = parsed.title?.trim() || `${category.name} — ${titlePrefix}`;
      const { data: createdIssue, error: issueErr } = await supabaseAdmin
        .from('master_issues')
        .insert({
          title: shortTitle,
          description: parsed.description,
          category_id: category.id,
          department_id: category.default_department_id,
          jurisdiction_id: matchedJurisdiction?.id || null,
          primary_reporter_id: req.profile.id,
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          gps_accuracy_meters: parsed.gps_accuracy_meters ?? null,
          address: parsed.address || null,
          locality: parsed.locality || matchedJurisdiction?.locality_names?.[0] || 'Mangalore',
          ward: parsed.ward || matchedJurisdiction?.code || null,
          status: 'community_verification',
          verification_status: 'community_verification',
          community_approval_count: 0,
          community_rejection_count: 0,
          community_verification_started_at: nowIso,
          report_count: 1,
          is_demo_data: false,
        })
        .select('*')
        .single();

      if (issueErr) throw issueErr;
      masterIssueId = createdIssue.id;
      targetMasterIssue = createdIssue;
    }

    // 4. Insert individual report
    const { data: report, error: reportErr } = await supabaseAdmin
      .from('reports')
      .insert({
        reporter_id: req.profile.id,
        reporter_role: req.profile.role,
        title: parsed.title?.trim() || null,
        category_id: category.id,
        description: parsed.description,
        severity_observation: parsed.severity_observation,
        traffic_exposure_note: parsed.traffic_exposure_note || null,
        is_accident_prone: parsed.is_accident_prone,
        latitude: parsed.latitude,
        longitude: parsed.longitude,
        gps_accuracy_meters: parsed.gps_accuracy_meters ?? null,
        location_captured_at: parsed.location_captured_at || nowIso,
        location_permission_status: parsed.location_permission_status || 'granted',
        evidence_capture_method: parsed.evidence_capture_method || 'live_camera',
        address: parsed.address || null,
        locality: parsed.locality || matchedJurisdiction?.locality_names?.[0] || 'Mangalore',
        ward: parsed.ward || matchedJurisdiction?.code || null,
        master_issue_id: masterIssueId,
        status: 'community_verification',
        community_verification_started_at: nowIso,
        is_duplicate_candidate: Boolean(duplicateMatch),
        duplicate_similarity_score: duplicateMatch ? duplicateMatch.similarityScore : null,
      })
      .select('*')
      .single();

    if (reportErr) throw reportErr;

    // 5. Link report to master issue
    await supabaseAdmin.from('issue_reports').insert({
      master_issue_id: masterIssueId,
      report_id: report.id,
      link_type: duplicateMatch ? duplicateMatch.linkType : 'primary',
      similarity_score: duplicateMatch ? duplicateMatch.similarityScore : 100,
      distance_meters: duplicateMatch ? duplicateMatch.distanceMeters : 0,
      review_status: duplicateMatch ? duplicateMatch.reviewStatus : 'confirmed',
    });

    // 6. Upload media to Supabase Storage
    const uploadedMedia = [];
    for (const file of files) {
      const ext = file.originalname.split('.').pop() || 'jpg';
      const storagePath = `reports/${report.id}/${uuidv4()}.${ext}`;
      const { error: uploadErr } = await supabaseAdmin.storage
        .from('kudla360-evidence')
        .upload(storagePath, file.buffer, {
          contentType: file.mimetype,
          upsert: false,
        });

      if (!uploadErr) {
        const { data: pub } = supabaseAdmin.storage
          .from('kudla360-evidence')
          .getPublicUrl(storagePath);

        const { data: mediaRow } = await supabaseAdmin
          .from('report_media')
          .insert({
            report_id: report.id,
            master_issue_id: masterIssueId,
            storage_path: storagePath,
            public_url: pub.publicUrl,
            file_name: file.originalname,
            mime_type: file.mimetype,
            file_size_bytes: file.size,
            media_type: 'evidence',
            uploaded_by: req.profile.id,
          })
          .select('*')
          .single();

        if (mediaRow) uploadedMedia.push(mediaRow);
      }
    }

    // 7. Run AI-Assisted Evidence Analysis Adapter
    const analysisResult = await analyzeEvidence({
      categorySlug: category.slug,
      categoryName: category.name,
      description: parsed.description,
      severityObservation: parsed.severity_observation,
      mediaCount: files.length,
      mediaFiles: files,
    });

    const { data: evidenceRow } = await supabaseAdmin
      .from('evidence_analysis')
      .insert({
        report_id: report.id,
        master_issue_id: masterIssueId,
        ...analysisResult,
      })
      .select('*')
      .single();

    // 8. Run Infrastructure Intelligence Engine Risk Assessment
    const assessment = await assessMasterIssueRisk(masterIssueId);

    // 9. Reward points are NOT awarded on submission — only after Government approval of completed work.
    const pointsAwarded = 0;

    // 10. Identify nearby citizens within 1 km & send verification requests
    let nearbyVerification = { notifiedCount: 0, eligibleCount: 0 };
    if (targetMasterIssue) {
      nearbyVerification = await findAndNotifyNearbyCitizens({
        masterIssue: targetMasterIssue,
        report,
        categoryName: category.name,
        reporterId: req.profile.id,
      });
    }

    // 11. Create reporter notification & audit log
    await supabaseAdmin.from('notifications').insert({
      user_id: req.profile.id,
      title: `Report ${report.report_code} Received`,
      message: duplicateMatch
        ? `Your report was consolidated into existing Master Issue ${duplicateMatch.masterIssue.issue_code} to strengthen evidence.`
        : `Nearby citizens will now verify this issue. Once at least two citizens confirm it, it will be forwarded to the Government Department.`,
      type: assessment?.is_emergency ? 'emergency' : 'verification',
      related_issue_id: masterIssueId,
      related_report_id: report.id,
      metadata: {
        action_url: '/citizen/my-reports',
      },
    });

    await logAudit({
      user: req.profile,
      action: isNewMasterIssue ? 'REPORT_AND_ISSUE_CREATED' : 'DUPLICATE_REPORT_CONSOLIDATED',
      entityType: 'report',
      entityId: report.id,
      relatedIssueId: masterIssueId,
      newValue: {
        report_code: report.report_code,
        category: category.name,
        risk_score: assessment?.risk_score,
        is_duplicate: Boolean(duplicateMatch),
      },
    });

    return sendSuccess(
      res,
      duplicateMatch
        ? 'Report submitted and consolidated with existing master issue'
        : 'Report submitted and analyzed successfully',
      {
        report,
        master_issue_id: masterIssueId,
        consolidated_into_existing: Boolean(duplicateMatch),
        duplicate_match: duplicateMatch
          ? {
              issue_code: duplicateMatch.masterIssue.issue_code,
              distance_meters: duplicateMatch.distanceMeters,
              similarity_score: duplicateMatch.similarityScore,
            }
          : null,
        media: uploadedMedia,
        evidence_analysis: evidenceRow,
        assessment,
        points_awarded: pointsAwarded,
        community_verification: {
          status: 'community_verification',
          nearby_notified_count: nearbyVerification.notifiedCount,
          eligible_citizens_found: nearbyVerification.eligibleCount ?? nearbyVerification.notifiedCount,
        },
      },
      201
    );
  } catch (err) {
    return next(err);
  }
});

router.get('/my', authenticate, async (req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from('reports')
      .select(`
        *,
        category:issue_categories(id, name, slug),
        master_issue:master_issues(id, issue_code, status, priority_level, risk_score, evidence_confidence, recommended_action),
        media:report_media(id, public_url, file_name, media_type)
      `)
      .eq('reporter_id', req.profile.id)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return sendSuccess(res, 'User reports retrieved', { reports: data });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const { data: report, error } = await supabaseAdmin
      .from('reports')
      .select(`
        *,
        category:issue_categories(id, name, slug),
        master_issue:master_issues(*),
        media:report_media(*),
        evidence_analysis:evidence_analysis(*)
      `)
      .eq('id', req.params.id)
      .single();

    if (error || !report) throw new AppError('Report not found', 404);

    const isOfficial = OFFICIAL_ROLES.includes(req.profile.role);
    if (report.reporter_id !== req.profile.id && !isOfficial) {
      throw new AppError('Access denied to private report details.', 403);
    }

    return sendSuccess(res, 'Report details retrieved', { report });
  } catch (err) {
    return next(err);
  }
});

export default router;
