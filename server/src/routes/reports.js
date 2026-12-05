import express from 'express';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, OFFICIAL_ROLES, ROLES } from '../middleware/auth.js';
import { supabaseAdmin } from '../config/supabase.js';
import { createReportSchema } from '../validators/schemas.js';
import { sendSuccess, sendError, AppError } from '../utils/apiResponse.js';
import { detectDuplicateMasterIssue } from '../services/duplicateDetectionService.js';
import { analyzeEvidence } from '../services/aiEvidenceService.js';
import { assessMasterIssueRisk } from '../services/intelligenceEngine.js';
import { logAudit } from '../services/auditService.js';
import { findAndNotifyNearbyCitizens } from '../services/communityVerificationService.js';
import {
  createAndDispatchNotification,
  notifyFollowedLocationCitizens,
} from '../services/notificationService.js';
import { notifyRoleUsers } from '../services/workflowGuards.js';
import { resolveInfrastructureCategory } from '../services/categoryService.js';
import {
  suggestResponsibleAuthority,
  loadRoutingContext,
  persistRoutingRecord,
} from '../services/jurisdictionRoutingService.js';

const router = express.Router();
console.info('[reports] Loaded POST /api/reports router (2-citizen confirmation tracing active)');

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

const isMissingColumnError = (err) => Boolean(err && (err.code === '42703' || err.code === 'PGRST204'));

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

    // 2. Auto-suggest jurisdiction, highway ownership and department
    const routingCtx = await loadRoutingContext(supabaseAdmin);
    const routing = suggestResponsibleAuthority({
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      category,
      ...routingCtx,
    });
    const matchedJurisdiction = routing.jurisdiction;
    const routedDepartmentId = routing.department?.id || category.default_department_id;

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
    let currentMasterIssue = duplicateMatch?.masterIssue || null;
    const nowIso = new Date().toISOString();

    if (duplicateMatch) {
      masterIssueId = duplicateMatch.masterIssue.id;
      const { data: updatedIssue, error: countErr } = await supabaseAdmin
        .from('master_issues')
        .update({
          report_count: (duplicateMatch.masterIssue.report_count || 1) + 1,
          last_reported_at: nowIso,
        })
        .eq('id', masterIssueId)
        .select('*')
        .single();
      if (countErr) {
        return sendError(
          res,
          `Failed to update master issue report count: ${countErr.message || 'Database error'}`,
          500
        );
      }
      targetMasterIssue = updatedIssue || duplicateMatch.masterIssue;
      currentMasterIssue = targetMasterIssue;
    } else {
      isNewMasterIssue = true;
      const titlePrefix = parsed.locality || matchedJurisdiction?.name || 'Mangalore';
      const shortTitle = parsed.title?.trim() || `${category.name} — ${titlePrefix}`;

      let { data: createdIssue, error: issueErr } = await supabaseAdmin
        .from('master_issues')
        .insert({
          title: shortTitle,
          description: parsed.description,
          category_id: category.id,
          department_id: routedDepartmentId,
          jurisdiction_id: matchedJurisdiction?.id || null,
          highway_corridor_id: routing.highway?.id || null,
          routing_confidence: routing.confidence,
          routing_requires_review: routing.requires_review,
          routing_notes: routing.reasons.join(' '),
          latitude: parsed.latitude,
          longitude: parsed.longitude,
          gps_accuracy_meters: parsed.gps_accuracy_meters ?? null,
          address: parsed.address || null,
          locality: parsed.locality || matchedJurisdiction?.locality_names?.[0] || 'Mangalore',
          ward: parsed.ward || matchedJurisdiction?.code || matchedJurisdiction?.ward_number || null,
          status: 'community_verification',
          verification_status: 'community_verification',
          primary_reporter_id: req.profile.id,
          community_approval_count: 0,
          community_rejection_count: 0,
          community_verification_started_at: nowIso,
          forwarded_to_government_at: null,
          report_count: 1,
          is_demo_data: false,
        })
        .select('*')
        .single();

      // Fallback ONLY for missing optional columns (42703 / PGRST204), strictly preserving community_verification status
      if (isMissingColumnError(issueErr)) {
        const retryWithoutRoutingCols = await supabaseAdmin
          .from('master_issues')
          .insert({
            title: shortTitle,
            description: parsed.description,
            category_id: category.id,
            department_id: routedDepartmentId,
            jurisdiction_id: matchedJurisdiction?.id || null,
            latitude: parsed.latitude,
            longitude: parsed.longitude,
            gps_accuracy_meters: parsed.gps_accuracy_meters ?? null,
            address: parsed.address || null,
            locality: parsed.locality || matchedJurisdiction?.locality_names?.[0] || 'Mangalore',
            ward: parsed.ward || matchedJurisdiction?.code || matchedJurisdiction?.ward_number || null,
            status: 'community_verification',
            verification_status: 'community_verification',
            primary_reporter_id: req.profile.id,
            community_approval_count: 0,
            community_rejection_count: 0,
            community_verification_started_at: nowIso,
            forwarded_to_government_at: null,
            report_count: 1,
            is_demo_data: false,
          })
          .select('*')
          .single();
        createdIssue = retryWithoutRoutingCols.data;
        issueErr = retryWithoutRoutingCols.error;

        if (isMissingColumnError(issueErr)) {
          const minimalRetry = await supabaseAdmin
            .from('master_issues')
            .insert({
              title: shortTitle,
              description: parsed.description,
              category_id: category.id,
              department_id: routedDepartmentId,
              jurisdiction_id: matchedJurisdiction?.id || null,
              latitude: parsed.latitude,
              longitude: parsed.longitude,
              address: parsed.address || null,
              locality: parsed.locality || matchedJurisdiction?.locality_names?.[0] || 'Mangalore',
              ward: parsed.ward || matchedJurisdiction?.code || matchedJurisdiction?.ward_number || null,
              status: 'community_verification',
              verification_status: 'community_verification',
              report_count: 1,
              is_demo_data: false,
            })
            .select('*')
            .single();
          createdIssue = minimalRetry.data;
          issueErr = minimalRetry.error;
        }
      }

      if (issueErr) {
        if (issueErr.code === '23514' || isMissingColumnError(issueErr)) {
          return sendError(
            res,
            'Database schema does not support community_verification status or required confirmation fields. Cannot bypass the two-citizen confirmation rule.',
            503
          );
        }
        throw issueErr;
      }
      masterIssueId = createdIssue.id;
      targetMasterIssue = createdIssue;
      currentMasterIssue = createdIssue;
    }

    const initialReportStatus =
      currentMasterIssue?.status === 'community_verification' ? 'community_verification' : 'under_analysis';

    // 4. Insert individual report
    let { data: report, error: reportErr } = await supabaseAdmin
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
        status: initialReportStatus,
        community_verification_started_at: nowIso,
        is_duplicate_candidate: Boolean(duplicateMatch),
        duplicate_similarity_score: duplicateMatch ? duplicateMatch.similarityScore : null,
      })
      .select('*')
      .single();

    if (isMissingColumnError(reportErr)) {
      const retryRpt = await supabaseAdmin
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
          address: parsed.address || null,
          locality: parsed.locality || matchedJurisdiction?.locality_names?.[0] || 'Mangalore',
          ward: parsed.ward || matchedJurisdiction?.code || null,
          master_issue_id: masterIssueId,
          status: initialReportStatus,
          is_duplicate_candidate: Boolean(duplicateMatch),
          duplicate_similarity_score: duplicateMatch ? duplicateMatch.similarityScore : null,
        })
        .select('*')
        .single();
      report = retryRpt.data;
      reportErr = retryRpt.error;
    }

    if (reportErr) {
      if (reportErr.code === '23514' || isMissingColumnError(reportErr)) {
        return sendError(
          res,
          'Database schema does not support community_verification status or required fields for citizen reports. Cannot bypass the two-citizen confirmation rule.',
          503
        );
      }
      throw reportErr;
    }

    // 4b. Evaluate minimum 2 distinct citizen confirmation rule before forwarding to government
    const { data: issueReportsForThreshold, error: thresholdQueryErr } = await supabaseAdmin
      .from('reports')
      .select('id, reporter_id')
      .eq('master_issue_id', masterIssueId);

    if (thresholdQueryErr) {
      console.error('[reports][promotion] confirmation query failed:', {
        masterIssueId,
        code: thresholdQueryErr.code,
        message: thresholdQueryErr.message,
        details: thresholdQueryErr.details,
        hint: thresholdQueryErr.hint,
      });
      return sendError(
        res,
        `Failed to evaluate distinct citizen confirmations: ${thresholdQueryErr.message || 'Database query error'}`,
        500
      );
    }

    if (!Array.isArray(issueReportsForThreshold)) {
      console.error('[reports][promotion] confirmation query returned non-array:', { masterIssueId });
      return sendError(
        res,
        'Failed to evaluate distinct citizen confirmations: unexpected empty query result.',
        500
      );
    }

    const distinctCitizenCount = new Set(
      issueReportsForThreshold
        .map((r) => r?.reporter_id)
        .filter((id) => (typeof id === 'string' ? id.trim().length > 0 : Boolean(id)))
    ).size;

    console.info('[reports][promotion] confirmation query executed:', {
      masterIssueId,
      returnedRowCount: issueReportsForThreshold.length,
      distinctCitizenCount,
    });

    if (!isNewMasterIssue) {
      const { data: freshMaster, error: freshMasterErr } = await supabaseAdmin
        .from('master_issues')
        .select('id, status, verification_status, community_verified_at, forwarded_to_government_at')
        .eq('id', masterIssueId)
        .single();

      if (freshMasterErr || !freshMaster) {
        console.error('[reports][promotion] failed to read fresh master_issue:', {
          masterIssueId,
          code: freshMasterErr?.code,
          message: freshMasterErr?.message,
        });
        return sendError(
          res,
          `Failed to verify master issue state for confirmation promotion: ${freshMasterErr?.message || 'Master issue not found'}`,
          500
        );
      }
      currentMasterIssue = freshMaster;
    }

    let forwardedToGovernment =
      currentMasterIssue?.status !== 'community_verification' &&
      Boolean(currentMasterIssue?.forwarded_to_government_at || !isNewMasterIssue);

    const shouldPromote =
      distinctCitizenCount >= 2 && currentMasterIssue?.status === 'community_verification';

    console.info('[reports][promotion] threshold evaluation:', {
      masterIssueId,
      currentStatus: currentMasterIssue?.status || null,
      distinctCitizenCount,
      shouldPromote,
      alreadyForwarded: forwardedToGovernment,
    });

    if (shouldPromote) {
      const nowIso = new Date().toISOString();
      let promotedViaRpc = false;

      if (typeof supabaseAdmin.rpc === 'function') {
        const { data: rpcResult, error: rpcErr } = await supabaseAdmin.rpc(
          'promote_master_issue_if_confirmed',
          {
            p_master_issue_id: masterIssueId,
            p_promoted_at: nowIso,
          }
        );

        const rpcMissing = rpcErr && (rpcErr.code === 'PGRST202' || rpcErr.code === '42883');
        if (rpcErr && !rpcMissing) {
          console.error('[reports][promotion] atomic RPC error:', {
            masterIssueId,
            code: rpcErr.code,
            message: rpcErr.message,
            details: rpcErr.details,
            hint: rpcErr.hint,
          });
          return sendError(
            res,
            `Failed to promote confirmed incident to government queue: ${rpcErr.message || 'Database error'}`,
            500
          );
        }

        if (!rpcErr) {
          const row = Array.isArray(rpcResult) ? rpcResult[0] : rpcResult;
          if (!row) {
            return sendError(
              res,
              'Failed to promote confirmed incident to government queue: empty promotion result.',
              500
            );
          }
          promotedViaRpc = true;
          console.info('[reports][promotion] atomic RPC result:', { masterIssueId, row });
          if (row.promoted || row.already_forwarded) {
            report.status = 'under_analysis';
            forwardedToGovernment = true;
          }
        }
      }

      if (!promotedViaRpc) {
        const previousState = {
          status: currentMasterIssue.status,
          verification_status: currentMasterIssue.verification_status ?? 'community_verification',
          community_verified_at: currentMasterIssue.community_verified_at ?? null,
          forwarded_to_government_at: currentMasterIssue.forwarded_to_government_at ?? null,
        };

        const { data: updatedMasterRows, error: fwdErr } = await supabaseAdmin
          .from('master_issues')
          .update({
            status: 'under_analysis',
            verification_status: 'unverified',
            community_verified_at: nowIso,
            forwarded_to_government_at: nowIso,
          })
          .eq('id', masterIssueId)
          .eq('status', 'community_verification')
          .select('id, status, verification_status, community_verified_at, forwarded_to_government_at');

        if (fwdErr) {
          console.error('[reports][promotion] master_issues UPDATE error:', {
            masterIssueId,
            code: fwdErr.code,
            message: fwdErr.message,
            details: fwdErr.details,
            hint: fwdErr.hint,
          });
          return sendError(
            res,
            `Failed to promote master issue to government queue: ${fwdErr.message || 'Database update error'}`,
            500
          );
        }

        if (!Array.isArray(updatedMasterRows) || updatedMasterRows.length === 0 || updatedMasterRows[0].status !== 'under_analysis') {
          console.error('[reports][promotion] master_issues UPDATE affected 0 rows or did not transition to under_analysis:', {
            masterIssueId,
            updatedMasterRows,
          });
          return sendError(
            res,
            'Failed to confirm master issue promotion in database (no rows transitioned to under_analysis).',
            500
          );
        }

        console.info('[reports][promotion] master_issues UPDATE succeeded:', {
          masterIssueId,
          updatedStatus: updatedMasterRows[0].status,
          forwardedAt: updatedMasterRows[0].forwarded_to_government_at,
        });

        const { data: updatedReportsRows, error: reportsUpdErr } = await supabaseAdmin
          .from('reports')
          .update({ status: 'under_analysis' })
          .eq('master_issue_id', masterIssueId)
          .eq('status', 'community_verification')
          .select('id, status');

        if (reportsUpdErr) {
          console.error('[reports][promotion] linked reports UPDATE error:', {
            masterIssueId,
            code: reportsUpdErr.code,
            message: reportsUpdErr.message,
            details: reportsUpdErr.details,
            hint: reportsUpdErr.hint,
          });
          const { error: rollbackErr } = await supabaseAdmin
            .from('master_issues')
            .update(previousState)
            .eq('id', masterIssueId);

          if (rollbackErr) {
            console.error('[reports][promotion] master_issues rollback error:', rollbackErr);
          }

          return sendError(
            res,
            `Failed to update linked citizen reports during confirmation promotion: ${reportsUpdErr.message || 'Database update error'}`,
            500
          );
        }

        console.info('[reports][promotion] linked reports UPDATE succeeded:', {
          masterIssueId,
          updatedReportsCount: Array.isArray(updatedReportsRows) ? updatedReportsRows.length : 0,
        });

        report.status = 'under_analysis';
        forwardedToGovernment = true;
      }
    }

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

    // 10. Identify nearby citizens within 1 km & send verification requests (while awaiting confirmation)
    let nearbyVerification = { notifiedCount: 0, eligibleCount: 0 };
    if (targetMasterIssue && !forwardedToGovernment) {
      nearbyVerification = await findAndNotifyNearbyCitizens({
        masterIssue: targetMasterIssue,
        report,
        categoryName: category.name,
        reporterId: req.profile.id,
      });
    }

    // 10b. Notify citizens with saved frequent locations (<= 1 km, respecting preferences & dedupe)
    // Skip users who already received a Community Verification Required notification for this issue.
    if (targetMasterIssue) {
      await notifyFollowedLocationCitizens({
        masterIssue: targetMasterIssue,
        report,
        reporterId: req.profile.id,
        categoryName: category.name,
        excludeUserIds: !forwardedToGovernment ? nearbyVerification?.notifiedUserIds || [] : [],
      });
    }

    // 11. Create reporter notification & dispatch push
    await createAndDispatchNotification(
      supabaseAdmin,
      {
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
      },
      { fallbackType: 'verification' }
    );

    // 11b. Notify active Government Admins / Department Officers on new incident (deduplicated)
    if (isNewMasterIssue && !forwardedToGovernment && targetMasterIssue) {
      await notifyRoleUsers(supabaseAdmin, ['government_admin', 'department_officer'], {
        title: `New Citizen Report: ${targetMasterIssue.issue_code || report.report_code}`,
        message: `${category.name} reported near ${parsed.locality || 'Mangalore'} (awaiting community verification).`,
        type: assessment?.is_emergency ? 'emergency' : 'info',
        relatedIssueId: masterIssueId,
        metadata: { action_url: `/gov/issues?issue=${masterIssueId}` },
      });
    }

    const { error: routingPersistError } = await persistRoutingRecord(supabaseAdmin, {
      suggestion: routing,
      categoryId: category.id,
      masterIssueId,
      reportId: report.id,
    });
    if (routingPersistError) {
      console.warn('[routing] audit row not stored:', routingPersistError.message);
    }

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

    if (forwardedToGovernment) {
      const { data: finalMasterCheck, error: finalMasterCheckErr } = await supabaseAdmin
        .from('master_issues')
        .select('id, status, forwarded_to_government_at')
        .eq('id', masterIssueId)
        .single();

      console.info('[reports][promotion] final post-pipeline status check:', {
        masterIssueId,
        finalStatus: finalMasterCheck?.status || null,
        forwardedAt: finalMasterCheck?.forwarded_to_government_at || null,
        error: finalMasterCheckErr
          ? { code: finalMasterCheckErr.code, message: finalMasterCheckErr.message }
          : null,
      });

      if (finalMasterCheckErr || !finalMasterCheck || finalMasterCheck.status === 'community_verification') {
        return sendError(
          res,
          `Forwarding verification failed: master issue remained in "${finalMasterCheck?.status || 'unknown'}" after downstream steps.`,
          500
        );
      }
    }

    return sendSuccess(
      res,
      forwardedToGovernment
        ? duplicateMatch
          ? 'Report consolidated — 2-citizen confirmation threshold reached and forwarded to government'
          : 'Report submitted and analyzed successfully'
        : 'Report submitted — awaiting 2nd distinct citizen confirmation before forwarding to government',
      {
        report,
        master_issue_id: masterIssueId,
        distinct_citizen_confirmations: distinctCitizenCount,
        forwarded_to_government: forwardedToGovernment,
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
        routing,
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
      .maybeSingle();

    if (error) throw error;
    if (!report) throw new AppError('Report not found', 404);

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
