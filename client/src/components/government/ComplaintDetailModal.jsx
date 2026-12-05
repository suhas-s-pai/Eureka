import { useEffect, useId, useRef, useState } from 'react';
import {
  X,
  CheckCircle2,
  XCircle,
  HelpCircle,
  Wrench,
  Users,
  HardHat,
  MapPin,
  BrainCircuit,
  Building2,
  ShieldAlert,
  Camera,
  FileCheck2,
  Clock,
  ExternalLink,
  AlertTriangle,
  ScrollText,
  Send,
  Star,
} from 'lucide-react';
import api from '../../services/api';
import MapPicker from '../MapPicker';
import {
  PriorityBadge,
  StatusBadge,
  VerificationBadge,
  ConfirmationEligibilityBadge,
  DemoBadge,
} from '../StatusBadge';
import { useToast } from '../../contexts/ToastContext';
import { useAuth } from '../../contexts/AuthContext';

const ACTIVE_RR_STATUSES = [
  'pending_team_response',
  'accepted',
  'quotation_submitted',
  'quotation_approved',
  'work_order_created',
];

const ACTIVE_FV_STATUSES = ['pending', 'assigned', 'in_progress', 'in_review', 'report_submitted'];

const ACTIVE_WO_STATUSES = [
  'awaiting_approval',
  'work_order_created',
  'assigned',
  'accepted',
  'in_progress',
  'work_submitted',
  'repair_completed',
  'verification_pending',
  'awaiting_repair_verification',
  'awaiting_government_approval',
];

export default function ComplaintDetailModal({ detail, onClose, onUpdated }) {
  const toast = useToast();
  const { profile } = useAuth();
  const dialogRef = useRef(null);
  const titleId = useId();

  const issue = detail?.issue;
  const linkedReports = detail?.linked_reports || [];
  const evidenceAnalysis = detail?.evidence_analysis || [];
  const repairRequests = detail?.repair_requests || [];
  const verificationRequests = detail?.verification_requests || [];
  const auditHistory = detail?.audit_history || [];
  const workOrders = issue?.work_orders || [];
  const inspections = issue?.inspections || [];

  const canAct = ['government_admin', 'department_officer'].includes(profile?.role);
  const isPothole =
    String(issue?.category?.slug || '').toLowerCase() === 'roads-potholes' ||
    String(issue?.category?.name || '').toLowerCase().includes('pothole');
  const isVerified =
    ['official_verified', 'field_verified'].includes(issue?.verification_status) ||
    [
      'verified',
      'prioritised',
      'repair_requested',
      'quotation_submitted',
      'quotation_approved',
      'inspection_assigned',
      'inspection_submitted',
      'work_order_created',
      'assigned',
      'in_progress',
      'repair_completed',
      'awaiting_repair_verification',
      'resolved',
      'reopened',
    ].includes(issue?.status);

  // Reference data for assignment pickers
  const [teams, setTeams] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selectedAssignmentDeptId, setSelectedAssignmentDeptId] = useState('');
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Verification & Intelligent Staff Assignment state
  const [verifyNotes, setVerifyNotes] = useState('');
  const [step1Panel, setStep1Panel] = useState(null); // null | 'proceed_verification' | 'additional_info'
  const [staffRecs, setStaffRecs] = useState(null);
  const [recsLoading, setRecsLoading] = useState(false);
  const [requiredWorkersOverride, setRequiredWorkersOverride] = useState('');
  const [selectedLeaderKey, setSelectedLeaderKey] = useState(''); // `${teamId}::${leaderId}`
  const [proceedReason, setProceedReason] = useState('');
  const [proceedDeadline, setProceedDeadline] = useState('');
  const [proceedConfirmed, setProceedConfirmed] = useState(false);
  const [allowReassignStaff, setAllowReassignStaff] = useState(false);
  const [reassignStaffReason, setReassignStaffReason] = useState('');

  // Workflow B: Request Additional Information -> Field Engineer state
  const [selectedInfoEngineerId, setSelectedInfoEngineerId] = useState('');
  const [requestedInfoDetails, setRequestedInfoDetails] = useState('');
  const [infoInstructions, setInfoInstructions] = useState('');
  const [infoDeadline, setInfoDeadline] = useState('');
  const [infoConfirmed, setInfoConfirmed] = useState(false);
  const [infoReviewNotes, setInfoReviewNotes] = useState('');

  // Selected pothole resolution view: null | 'hire_repair_team' | 'field_engineer'
  const [activePathView, setActivePathView] = useState(null);

  // Option 1: Hire Repair Team state
  const [selectedTeamId, setSelectedTeamId] = useState('');
  const [repairScopeNotes, setRepairScopeNotes] = useState('');
  const [repairTargetDate, setRepairTargetDate] = useState('');
  const [quotationRequired, setQuotationRequired] = useState(true);
  const [allowReassignTeam, setAllowReassignTeam] = useState(false);
  const [reassignReasonTeam, setReassignReasonTeam] = useState('');
  const [quoteReviewNotes, setQuoteReviewNotes] = useState('');
  const [quoteTargetDate, setQuoteTargetDate] = useState('');

  // Option 2: Field Engineer state
  const [selectedEngineerId, setSelectedEngineerId] = useState('');
  const [engReason, setEngReason] = useState('On-site pothole damage measurement and repair method assessment');
  const [engInstructions, setEngInstructions] = useState('');
  const [engDeadline, setEngDeadline] = useState('');
  const [allowReassignEng, setAllowReassignEng] = useState(false);
  const [reassignReasonEng, setReassignReasonEng] = useState('');

  // Post-Inspection Government Decision state
  const [postDecision, setPostDecision] = useState('arrange_government_crew');
  const [postNotes, setPostNotes] = useState('');
  const [govCrewTeamId, setGovCrewTeamId] = useState('');
  const [govCrewEstCost, setGovCrewEstCost] = useState('');
  const [govCrewDate, setGovCrewDate] = useState('');
  const [govCrewEquip, setGovCrewEquip] = useState('');
  const [reinsEngId, setReinsEngId] = useState('');

  // Standard (non-pothole) assignment state
  const [stdMode, setStdMode] = useState(null); // null | 'work_order' | 'field_verify'
  const [stdTeamId, setStdTeamId] = useState('');
  const [stdCost, setStdCost] = useState(15000);
  const [stdDate, setStdDate] = useState('');
  const [stdNotes, setStdNotes] = useState('');

  // Work order completion verification state
  const [woDecision, setWoDecision] = useState('approved_resolved');
  const [woObs, setWoObs] = useState('');

  // Open native modal dialog cleanly
  useEffect(() => {
    const dlg = dialogRef.current;
    if (detail && dlg && !dlg.open) {
      dlg.showModal();
    } else if (!detail && dlg?.open) {
      dlg.close();
    }
  }, [detail]);

  // Load teams & engineers when modal opens
  useEffect(() => {
    if (!detail) return;
    setActivePathView(
      issue?.execution_path === 'hire_repair_team' || issue?.execution_path === 'field_engineer'
        ? issue.execution_path
        : null
    );
    setRepairScopeNotes(
      issue ? `Pothole repair at ${issue.address || issue.locality || 'Mangalore'}: ${issue.title}` : ''
    );
    setAllowReassignTeam(false);
    setReassignReasonTeam('');
    setAllowReassignEng(false);
    setReassignReasonEng('');
    setStep1Panel(null);
    setStaffRecs(null);
    setRequiredWorkersOverride('');
    setSelectedLeaderKey('');
    setProceedReason(
      issue ? `On-site verification for ${issue.issue_code}: ${issue.title}` : ''
    );
    setProceedDeadline('');
    setProceedConfirmed(false);
    setSelectedInfoEngineerId('');
    setRequestedInfoDetails('');
    setInfoDeadline('');
    setInfoConfirmed(false);
    setAllowReassignStaff(false);
    setReassignStaffReason('');
    const initialDeptId = issue?.department_id || issue?.category?.default_department_id || '';
    setSelectedAssignmentDeptId(initialDeptId);

    setRecsLoading(true);
    setLoadError('');
    Promise.allSettled([
      api.get('/resources/teams'),
      api.get('/reference/departments'),
      api.get(
        `/issues/${issue.id}/staff-recommendations${
          initialDeptId ? `?department_id=${encodeURIComponent(initialDeptId)}` : ''
        }`
      ),
    ])
      .then(([tRes, dRes, rRes]) => {
        const errs = [];
        if (tRes.status === 'fulfilled') {
          setTeams(tRes.value.data?.data?.teams || []);
        } else {
          setTeams([]);
          errs.push(`Teams: ${tRes.reason?.message || 'Failed to load teams'}`);
        }
        if (dRes.status === 'fulfilled') {
          setDepartments(dRes.value.data?.data?.departments || []);
        } else {
          setDepartments([]);
          errs.push(`Departments: ${dRes.reason?.message || 'Failed to load departments'}`);
        }
        if (rRes.status === 'fulfilled') {
          setStaffRecs(rRes.value.data?.data || null);
        } else {
          setStaffRecs(null);
          errs.push(`Recommendations: ${rRes.reason?.message || 'Failed to load staff recommendations'}`);
        }
        if (errs.length > 0) setLoadError(errs.join(' • '));
      })
      .finally(() => setRecsLoading(false));
  }, [detail?.issue?.id]);

  const reloadStaffRecommendations = async (
    reqWorkers = requiredWorkersOverride,
    deptId = selectedAssignmentDeptId
  ) => {
    if (!issue?.id) return;
    setRecsLoading(true);
    try {
      const params = new URLSearchParams();
      if (reqWorkers) params.set('required_workers', String(reqWorkers));
      if (deptId) params.set('department_id', String(deptId));
      const qs = params.toString();
      const { data } = await api.get(`/issues/${issue.id}/staff-recommendations${qs ? `?${qs}` : ''}`);
      setStaffRecs(data.data);
    } catch (err) {
      toast.error(err.message || 'Could not refresh department staff recommendations');
    } finally {
      setRecsLoading(false);
    }
  };

  const handleAssignmentDepartmentChange = (nextDeptId) => {
    setSelectedAssignmentDeptId(nextDeptId);
    setSelectedLeaderKey('');
    setSelectedInfoEngineerId('');
    setSelectedEngineerId('');
    setProceedConfirmed(false);
    setInfoConfirmed(false);
    reloadStaffRecommendations(requiredWorkersOverride, nextDeptId);
  };

  const handleProceedVerificationAssign = async (e, savePending = false) => {
    if (e) e.preventDefault();
    if (!savePending) {
      if (!selectedLeaderKey) return toast.error('Select an eligible Team Leader first.');
      if (!proceedConfirmed) return toast.error('Confirm the team leader and worker count assignment before submitting.');
    }
    if (proceedReason.trim().length < 5) {
      return toast.error('Please enter verification instructions (min 5 characters).');
    }
    const [teamId, leaderId] = selectedLeaderKey ? selectedLeaderKey.split('::') : [null, null];
    setSubmitting(true);
    try {
      const { data } = await api.post(`/issues/${issue.id}/proceed-verification`, {
        department_id: selectedAssignmentDeptId || undefined,
        team_id: teamId || undefined,
        team_leader_id: leaderId || undefined,
        required_workers: requiredWorkersOverride ? Number(requiredWorkersOverride) : undefined,
        reason: proceedReason.trim(),
        deadline: proceedDeadline || undefined,
        allow_reassignment: allowReassignStaff,
        reassignment_reason: allowReassignStaff ? reassignStaffReason.trim() : undefined,
        save_pending: savePending,
      });
      toast.success(data.message || 'Verification assignment updated');
      setStep1Panel(null);
      setProceedConfirmed(false);
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestAdditionalInfoAssign = async (e, savePending = false) => {
    if (e) e.preventDefault();
    if (requestedInfoDetails.trim().length < 5) {
      return toast.error('Please enter the specific additional information required (min 5 characters).');
    }
    if (!savePending) {
      if (!selectedInfoEngineerId) return toast.error('Select an eligible Field Engineer first.');
      if (!infoConfirmed) return toast.error('Confirm the Field Engineer assignment before submitting.');
      if (hasAnyActiveAssignment && !allowReassignStaff) {
        return toast.error('An active assignment exists. Authorize reassignment explicitly to proceed.');
      }
      if (allowReassignStaff && reassignStaffReason.trim().length < 5) {
        return toast.error('Provide an explicit reassignment reason (min 5 characters).');
      }
    }
    setSubmitting(true);
    try {
      const { data } = await api.post(`/issues/${issue.id}/request-additional-info`, {
        department_id: selectedAssignmentDeptId || undefined,
        engineer_id: selectedInfoEngineerId || undefined,
        requested_info_details: requestedInfoDetails.trim(),
        instructions: infoInstructions.trim() || undefined,
        deadline: infoDeadline || undefined,
        allow_reassignment: allowReassignStaff,
        reassignment_reason: allowReassignStaff ? reassignStaffReason.trim() : undefined,
        save_pending: savePending,
      });
      toast.success(data.message || 'Field Engineer assigned for additional information');
      setStep1Panel(null);
      setInfoConfirmed(false);
      setInfoInstructions('');
      setAllowReassignStaff(false);
      setReassignStaffReason('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewFieldInspection = async (inspectionId, action) => {
    if (['needs_info', 'reject'].includes(action) && infoReviewNotes.trim().length < 5) {
      return toast.error('Please enter remarks or follow-up questions (min 5 characters).');
    }
    setSubmitting(true);
    try {
      await api.patch(`/inspections/${inspectionId}/review`, {
        action,
        reason: infoReviewNotes.trim() || undefined,
      });
      toast.success(
        action === 'approve'
          ? 'Field Engineer findings approved and complaint verified!'
          : action === 'needs_info'
          ? 'Follow-up information requested from Field Engineer.'
          : 'Field Engineer report rejected.'
      );
      setInfoReviewNotes('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (!detail || !issue) return null;

  const approvedExternalTeams = teams.filter(
    (t) => t.team_type === 'external' && t.approval_status === 'approved' && !t.is_suspended
  );
  const governmentCrews = teams.filter(
    (t) => t.team_type !== 'external' && t.approval_status !== 'suspended' && !t.is_suspended
  );
  const eligibleEngineers = staffRecs?.workflow_b_field_engineers?.eligible || [];
  const ineligibleEngineers = staffRecs?.workflow_b_field_engineers?.ineligible || [];

  const renderDepartmentSelector = (label = 'Assignment Department Filter') => (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-800/60 bg-[#071c12] px-3 py-2">
      <label className="text-[11px] font-semibold text-emerald-200">{label}:</label>
      <select
        aria-label={label}
        className="input-field w-auto min-w-[220px] py-1 text-xs"
        value={selectedAssignmentDeptId}
        onChange={(e) => handleAssignmentDepartmentChange(e.target.value)}
      >
        <option value="">All / Issue Default Department</option>
        {departments.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
    </div>
  );

  const activeRepairReq = repairRequests.find((r) => ACTIVE_RR_STATUSES.includes(r.status));
  const latestRepairReq = repairRequests[0];
  const activeVerificationReq = verificationRequests.find((v) => ACTIVE_FV_STATUSES.includes(v.status));
  const activeWorkOrder = workOrders.find((w) => ACTIVE_WO_STATUSES.includes(w.status));
  const latestWorkOrder = workOrders[0];
  const hasAnyActiveAssignment = Boolean(activeRepairReq || activeVerificationReq || activeWorkOrder);

  const pendingInspection = inspections.find((i) => i.government_review_status === 'pending_verification');
  const latestInspection = inspections[0];

  const handleVerifyComplaint = async (decision) => {
    if (['reject', 'needs_info'].includes(decision) && verifyNotes.trim().length < 5) {
      toast.error('Please enter notes or a reason (at least 5 characters).');
      return;
    }
    setSubmitting(true);
    try {
      await api.post(`/issues/${issue.id}/verify`, {
        decision,
        notes: verifyNotes.trim() || undefined,
      });
      toast.success(
        decision === 'verify'
          ? 'Complaint verified! Resolution options are now unlocked.'
          : decision === 'reject'
          ? 'Complaint rejected and citizen notified.'
          : 'Requested additional information from citizen.'
      );
      setVerifyNotes('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleChooseOption = async (path) => {
    setActivePathView(path);
    if (!canAct) return;
    try {
      await api.post(`/issues/${issue.id}/execution-path`, { execution_path: path });
    } catch {
      // Execution path is also persisted when assigning team/engineer
    }
  };

  const handleSendRepairRequest = async (e) => {
    e.preventDefault();
    if (!selectedTeamId) return toast.error('Select an approved repair team first.');
    if (hasAnyActiveAssignment && !allowReassignTeam) {
      return toast.error('An active assignment already exists. Authorize reassignment explicitly to proceed.');
    }
    setSubmitting(true);
    try {
      await api.post('/repair-requests', {
        master_issue_id: issue.id,
        team_id: selectedTeamId,
        scope_notes: repairScopeNotes.trim(),
        target_date: repairTargetDate || null,
        quotation_required: quotationRequired,
        allow_reassignment: allowReassignTeam,
        reassignment_reason: allowReassignTeam ? reassignReasonTeam.trim() : undefined,
      });
      toast.success('Repair request sent to approved external repair team.');
      setSelectedTeamId('');
      setAllowReassignTeam(false);
      setReassignReasonTeam('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewQuotation = async (rrId, decision) => {
    if (decision === 'reject' && quoteReviewNotes.trim().length < 5) {
      return toast.error('Provide a rejection reason (min 5 characters).');
    }
    setSubmitting(true);
    try {
      await api.post(`/repair-requests/${rrId}/review-quotation`, {
        decision,
        review_notes: quoteReviewNotes.trim() || undefined,
        target_completion_date: quoteTargetDate || undefined,
      });
      toast.success(
        decision === 'approve'
          ? 'Quotation approved and Work Order created!'
          : 'Quotation rejected and returned to team.'
      );
      setQuoteReviewNotes('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssignEngineer = async (e) => {
    e.preventDefault();
    if (!selectedEngineerId) return toast.error('Select an eligible field engineer first.');
    if (hasAnyActiveAssignment && !allowReassignEng) {
      return toast.error('An active assignment already exists. Authorize reassignment explicitly to proceed.');
    }
    setSubmitting(true);
    try {
      await api.post('/inspections/requests', {
        master_issue_id: issue.id,
        engineer_id: selectedEngineerId,
        department_id: selectedAssignmentDeptId || undefined,
        reason: engReason.trim(),
        instructions: engInstructions.trim() || undefined,
        deadline: engDeadline || null,
        execution_path: isPothole ? 'field_engineer' : undefined,
        allow_reassignment: allowReassignEng,
        reassignment_reason: allowReassignEng ? reassignReasonEng.trim() : undefined,
      });
      toast.success('Field engineer assigned for on-site inspection.');
      setSelectedEngineerId('');
      setAllowReassignEng(false);
      setReassignReasonEng('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostInspectionDecision = async (e, inspectionId) => {
    e.preventDefault();
    if (postDecision === 'request_reinspection' && postNotes.trim().length < 5) {
      return toast.error('Please enter instructions or questions for the follow-up inspection.');
    }
    setSubmitting(true);
    try {
      await api.post(`/inspections/${inspectionId}/decision`, {
        decision: postDecision,
        notes: postNotes.trim() || undefined,
        team_id: postDecision === 'arrange_government_crew' ? govCrewTeamId || null : null,
        estimated_cost: govCrewEstCost ? Number(govCrewEstCost) : undefined,
        target_completion_date: govCrewDate || null,
        required_equipment: govCrewEquip.trim() || undefined,
        reassign_engineer_id: postDecision === 'request_reinspection' ? reinsEngId || null : null,
      });
      toast.success(
        postDecision === 'arrange_government_crew'
          ? 'Government repair crew work order created!'
          : postDecision === 'hire_external_team'
          ? 'Inspection approved. Select an approved external repair team below.'
          : 'Re-inspection / additional info requested.'
      );
      setPostNotes('');
      if (postDecision === 'hire_external_team') {
        setActivePathView('hire_repair_team');
      }
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStandardWorkOrder = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api.post('/work-orders', {
        master_issue_id: issue.id,
        department_id: issue.department_id,
        title: `Repair: ${issue.title}`,
        work_description: stdNotes.trim() || issue.description || issue.title,
        estimated_cost: Number(stdCost || 15000),
        target_completion_date: stdDate || null,
        team_id: stdTeamId || null,
        instructions: stdNotes.trim() || null,
      });
      toast.success('Work order created.');
      setStdMode(null);
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyWorkCompletion = async (e, woId) => {
    e.preventDefault();
    if (woObs.trim().length < 5) return toast.error('Please enter verification observations (min 5 chars).');
    setSubmitting(true);
    try {
      await api.post(`/work-orders/${woId}/verify`, {
        verification_status: woDecision,
        observations: woObs.trim(),
      });
      toast.success(
        woDecision === 'approved_resolved'
          ? 'Completion verified! Complaint marked resolved and citizen notified.'
          : 'Completion rejected and reopened for rework.'
      );
      setWoObs('');
      await onUpdated(issue.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const distinctConfirmations = issue?.distinct_citizen_confirmations ?? 0;
  const communityApprovals = issue?.community_approval_count ?? 0;
  const isEligibleForGovReview =
    Boolean(issue?.eligible_for_government_review) ||
    communityApprovals >= 2 ||
    distinctConfirmations >= 2 ||
    (issue?.status && issue.status !== 'community_verification' && issue.status !== 'rejected_with_reason');
  const awaitingMinConfirmations =
    issue?.status === 'community_verification' && !isEligibleForGovReview;

  const latestAssessment = (issue.risk_assessments || []).sort(
    (a, b) => new Date(b.assessed_at) - new Date(a.assessed_at)
  )[0];

  const handleDialogClose = () => {
    if (dialogRef.current?.open) dialogRef.current.close();
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        handleDialogClose();
      }}
      className="m-auto max-h-[92vh] w-[96vw] max-w-5xl rounded-2xl border border-emerald-700/70 bg-[#0b2719] p-0 text-emerald-50 shadow-2xl"
    >
      <div className="sticky top-0 z-20 flex items-start justify-between gap-4 border-b border-emerald-800/70 bg-[#071c12] px-6 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold text-emerald-400">{issue.issue_code}</span>
            {issue.is_demo_data && <DemoBadge />}
            <span className="rounded bg-emerald-900/80 px-2 py-0.5 text-xs font-semibold text-emerald-200">
              {issue.category?.name || 'Infrastructure'}
            </span>
            <PriorityBadge level={issue.priority_level} isEmergency={issue.is_emergency} />
            <VerificationBadge status={issue.verification_status} />
            <StatusBadge status={issue.status} />
            <ConfirmationEligibilityBadge
              eligible={isEligibleForGovReview}
              distinctConfirmations={distinctConfirmations}
            />
            {issue.execution_path && (
              <span className="rounded-full border border-sky-400/50 bg-sky-500/20 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-sky-200">
                Path: {issue.execution_path.replace(/_/g, ' ')}
              </span>
            )}
          </div>
          <h1 id={titleId} className="mt-1.5 text-lg font-bold text-white">
            {issue.title}
          </h1>
        </div>
        <button
          type="button"
          onClick={handleDialogClose}
          aria-label="Close complaint detail view"
          className="rounded-lg border border-emerald-800 p-1.5 text-emerald-300 hover:bg-emerald-900/60 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-6 p-6 text-sm">
        {loadError && (
          <div className="rounded-lg border border-amber-500/60 bg-amber-950/35 px-4 py-2.5 text-xs text-amber-200">
            <strong>Notice:</strong> {loadError}
          </div>
        )}
        {/* 1. Core Complaint Summary, Description, Jurisdiction & AI Severity */}
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4">
              <h2 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                Complaint Description
              </h2>
              <p className="text-sm leading-relaxed text-emerald-50">{issue.description || 'No description provided.'}</p>
              <div className="mt-3 grid gap-2 border-t border-emerald-900/60 pt-3 text-xs text-emerald-200/80 sm:grid-cols-3">
                <div>
                  <strong>Submitted:</strong>{' '}
                  {new Date(issue.first_reported_at || issue.created_at).toLocaleString()}
                </div>
                <div>
                  <strong>Citizen Submissions:</strong> {issue.report_count || linkedReports.length || 1}
                </div>
                <div>
                  <strong>Community Confirmations:</strong> {Math.min(2, communityApprovals)} / 2 ({distinctConfirmations} distinct reporters)
                </div>
              </div>
            </div>

            {/* Jurisdiction & Responsible Department */}
            <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4">
              <h2 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                <Building2 className="h-4 w-4" />
                Jurisdiction &amp; Responsible Department
              </h2>
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <div>
                  <span className="text-emerald-300/70">Responsible Department</span>
                  <p className="font-semibold text-white">
                    {issue.department?.name || 'Unassigned'} {issue.department?.code ? `(${issue.department.code})` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-emerald-300/70">Jurisdiction / Authority</span>
                  <p className="font-semibold text-white">
                    {issue.jurisdiction?.name || issue.ward || 'Mangalore'}
                    {issue.jurisdiction?.authority_name ? ` — ${issue.jurisdiction.authority_name}` : ''}
                  </p>
                </div>
              </div>
              {issue.routing_notes && (
                <p className="mt-2 text-[11px] text-emerald-200/75">
                  Routing note ({issue.routing_confidence ?? '—'}% conf.): {issue.routing_notes}
                </p>
              )}
            </div>

            {/* AI Severity Recommendation & Evidence Analysis */}
            <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4">
              <h2 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                <BrainCircuit className="h-4 w-4" />
                AI-Generated Severity Recommendation
              </h2>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg border border-emerald-900 bg-[#04110b] p-2.5">
                  <span className="text-[11px] text-emerald-300/70">Risk Score</span>
                  <p className="font-mono text-base font-bold text-white">{issue.risk_score}/100</p>
                </div>
                <div className="rounded-lg border border-emerald-900 bg-[#04110b] p-2.5">
                  <span className="text-[11px] text-emerald-300/70">Confidence</span>
                  <p className="font-mono text-base font-bold text-white">{issue.evidence_confidence}%</p>
                </div>
                <div className="rounded-lg border border-emerald-900 bg-[#04110b] p-2.5">
                  <span className="text-[11px] text-emerald-300/70">Recommended Action</span>
                  <p className="font-semibold capitalize text-amber-300">
                    {(issue.recommended_action || 'urgent_verification').replace(/_/g, ' ')}
                  </p>
                </div>
              </div>
              {latestAssessment?.explanation_reasons?.length > 0 && (
                <ul className="mt-2.5 list-inside list-disc space-y-0.5 text-xs text-emerald-100/85">
                  {latestAssessment.explanation_reasons.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              )}
              {evidenceAnalysis.length > 0 && (
                <div className="mt-3 rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-2.5 text-xs">
                  <p className="font-semibold capitalize text-emerald-300">
                    Evidence Check: {evidenceAnalysis[0].outcome.replace(/_/g, ' ')}
                    {evidenceAnalysis[0].visible_damage_level
                      ? ` • Visible Damage: ${evidenceAnalysis[0].visible_damage_level}`
                      : ''}
                  </p>
                  <p className="mt-0.5 text-emerald-100/85">{evidenceAnalysis[0].summary}</p>
                  <p className="mt-1 text-[11px] text-emerald-300/60">{evidenceAnalysis[0].disclaimer}</p>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: GPS Location, Map & Uploaded Photos */}
          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                  <MapPin className="h-4 w-4" />
                  GPS Location &amp; Map
                </h2>
                {issue.latitude != null && issue.longitude != null && (
                  <a
                    href={`https://www.google.com/maps?q=${issue.latitude},${issue.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Maps
                  </a>
                )}
              </div>
              <p className="text-xs font-semibold text-white">{issue.address || issue.locality || 'Mangalore'}</p>
              <p className="mb-2 font-mono text-[11px] text-emerald-300/80">
                {issue.latitude != null
                  ? `${Number(issue.latitude).toFixed(5)}, ${Number(issue.longitude).toFixed(5)}`
                  : 'Coordinates unavailable'}
                {issue.gps_accuracy_meters != null ? ` • ±${Math.round(issue.gps_accuracy_meters)}m` : ''}
              </p>
              {issue.latitude != null && issue.longitude != null && (
                <MapPicker
                  mode="picker"
                  selectedPosition={{ lat: Number(issue.latitude), lng: Number(issue.longitude) }}
                  heightClass="h-44"
                />
              )}
            </div>

            <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4">
              <h2 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-400">
                <Camera className="h-4 w-4" />
                Uploaded Photographs ({issue.media?.length || 0})
              </h2>
              {issue.media?.length > 0 ? (
                <div className="grid grid-cols-2 gap-2">
                  {issue.media.map((m) => (
                    <a key={m.id} href={m.public_url} target="_blank" rel="noreferrer" className="group block">
                      <img
                        src={m.public_url}
                        alt={m.file_name || m.media_type}
                        className="h-24 w-full rounded-lg border border-emerald-900 object-cover transition group-hover:border-emerald-400"
                      />
                      <span className="mt-0.5 block truncate text-[10px] capitalize text-emerald-300/75">
                        {(m.media_type || 'evidence').replace(/_/g, ' ')}
                      </span>
                    </a>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-emerald-200/60">No photographs attached to this complaint.</p>
              )}
            </div>
          </div>
        </div>

        {/* Citizen-Submitted Information */}
        {linkedReports.length > 0 && (
          <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4">
            <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
              Citizen-Submitted Information ({linkedReports.length})
            </h2>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {linkedReports.map((lr) => {
                const r = lr.report || {};
                return (
                  <div key={lr.id} className="rounded-lg border border-emerald-900/70 bg-[#04110b] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-emerald-400">{r.report_code}</span>
                      <span className="rounded bg-emerald-900/70 px-1.5 py-0.5 text-[10px] capitalize text-emerald-200">
                        {lr.link_type} • {r.severity_observation || 'moderate'} severity
                      </span>
                    </div>
                    <p className="mt-1 text-emerald-50">{r.description}</p>
                    <p className="mt-1.5 text-[11px] text-emerald-300/75">
                      Reporter: {r.reporter?.full_name || r.reporter_role || 'Citizen'}
                      {r.is_accident_prone ? ' • Flagged Accident-Prone' : ''}
                      {r.traffic_exposure_note ? ` • Traffic: ${r.traffic_exposure_note}` : ''}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 2. GOVERNMENT OFFICIAL VERIFICATION GATE */}
        {!isVerified && issue.status !== 'rejected_with_reason' && canAct && (
          <div className="rounded-xl border-2 border-amber-500/60 bg-amber-950/25 p-5">
            <h2 className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <ShieldAlert className="h-4 w-4" />
              Step 1: Review &amp; Verify Complaint Before Assignment
            </h2>
            <p className="mt-1 text-xs text-emerald-100/80">
              Verify the citizen-submitted evidence, location, and jurisdiction. Resolution options will appear once this complaint is verified.
            </p>
            {awaitingMinConfirmations && (
              <div className="mt-3 rounded-lg border border-amber-400/50 bg-amber-950/60 p-3 text-xs text-amber-100">
                <strong>Awaiting Community Confirmation:</strong> This incident has{' '}
                {Math.min(2, communityApprovals)}/2 community confirmations ({distinctConfirmations} distinct reporter(s),{' '}
                {issue.report_count || 1} total submission(s)). Viewing this report does not approve or forward it—at least 2 distinct citizens must confirm before government verification can proceed.
              </div>
            )}
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="verify-notes" className="mb-1 block text-xs font-medium text-emerald-100">
                  Official Verification Notes (required if rejecting or requesting more info)
                </label>
                <textarea
                  id="verify-notes"
                  rows={2}
                  className="input-field"
                  placeholder="Enter verification remarks, site context, or rejection reason..."
                  value={verifyNotes}
                  onChange={(e) => setVerifyNotes(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={submitting || awaitingMinConfirmations}
                  onClick={() => handleVerifyComplaint('verify')}
                  className="btn-primary text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Verify Complaint
                </button>
                <button
                  type="button"
                  disabled={submitting || awaitingMinConfirmations}
                  onClick={() =>
                    setStep1Panel((p) => (p === 'proceed_verification' ? null : 'proceed_verification'))
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/70 bg-emerald-950/60 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/70 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Users className="h-4 w-4" />
                  Proceed for Verification (Assign Team Leader)
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    setStep1Panel((p) => (p === 'additional_info' ? null : 'additional_info'))
                  }
                  className="btn-secondary text-xs text-amber-200"
                >
                  <HelpCircle className="h-4 w-4" />
                  Request Additional Info
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleVerifyComplaint('reject')}
                  className="btn-danger text-xs"
                >
                  <XCircle className="h-4 w-4" />
                  Reject Complaint
                </button>
              </div>

              {/* WORKFLOW A: PROCEED FOR VERIFICATION -> TEAM LEADER + WORKER COUNT ENGINE */}
              {step1Panel === 'proceed_verification' && (
                <form
                  onSubmit={(e) => handleProceedVerificationAssign(e, false)}
                  className="mt-4 space-y-4 rounded-xl border border-emerald-500/60 bg-[#04110b] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-emerald-300">
                        Workflow A: Proceed for Verification — Intelligent Team Leader Assignment
                      </h3>
                      <p className="text-[11px] text-emerald-200/75">
                        {staffRecs?.workflow_a_team_leaders?.required_workers_basis ||
                          'Evaluates department, jurisdiction, leader availability, capacity & active worker count.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-emerald-200">Required Workers:</label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        className="input-field w-20 py-1 text-center font-mono text-xs"
                        placeholder={String(staffRecs?.workflow_a_team_leaders?.required_workers || 2)}
                        value={requiredWorkersOverride}
                        onChange={(e) => {
                          setRequiredWorkersOverride(e.target.value);
                          reloadStaffRecommendations(e.target.value || null);
                        }}
                      />
                    </div>
                  </div>

                  {renderDepartmentSelector('Team Leader Assignment Department')}

                  {recsLoading ? (
                    <p className="py-4 text-center text-emerald-200/75">Evaluating eligible Team Leaders &amp; worker capacity...</p>
                  ) : (
                    <>
                      {(() => {
                        const wfA = staffRecs?.workflow_a_team_leaders || {};
                        const eligible = wfA.eligible || [];
                        const ineligible = wfA.ineligible || [];
                        return (
                          <div className="space-y-3">
                            {eligible.length === 0 ? (
                              <div className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-950/30 p-3.5 text-amber-100">
                                <p className="font-bold text-amber-300">
                                  No Eligible Team Leader Satisfies All Requirements (Required Workers: {wfA.required_workers ?? 2})
                                </p>
                                <p className="text-[11px]">
                                  Invalid assignments are blocked automatically. Review why candidates were excluded below or save as pending assignment.
                                </p>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <p className="font-semibold text-emerald-200">
                                  Eligible Team Leaders ({eligible.length}) — Ranked by Workload, Capacity &amp; Skills
                                </p>
                                <div className="grid gap-3 md:grid-cols-2">
                                  {eligible.map((c) => {
                                    const key = `${c.team_id}::${c.leader_id}`;
                                    const selected = selectedLeaderKey === key;
                                    return (
                                      <label
                                        key={key}
                                        className={`cursor-pointer rounded-xl border p-3.5 transition ${
                                          selected
                                            ? 'border-emerald-400 bg-emerald-950/60 ring-1 ring-emerald-400'
                                            : c.is_recommended
                                            ? 'border-emerald-500/70 bg-[#071c12]'
                                            : 'border-emerald-800/60 bg-[#071c12]'
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="flex items-center gap-2">
                                            <input
                                              type="radio"
                                              name="wfA-leader"
                                              checked={selected}
                                              onChange={() => setSelectedLeaderKey(key)}
                                              className="accent-emerald-400"
                                            />
                                            <div>
                                              <span className="font-bold text-white">{c.leader_name}</span>
                                              <span className="ml-1.5 text-[10px] capitalize text-emerald-300">
                                                ({c.leader_role.replace(/_/g, ' ')})
                                              </span>
                                            </div>
                                          </div>
                                          {c.is_recommended ? (
                                            <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                              Recommended
                                            </span>
                                          ) : (
                                            <span className="rounded-full bg-slate-700/70 px-2 py-0.5 text-[10px] text-slate-200">
                                              Eligible
                                            </span>
                                          )}
                                        </div>
                                        <div className="mt-2 space-y-1 text-[11px] text-emerald-100/85">
                                          <p><strong>Team:</strong> {c.team_name} • <strong>Dept:</strong> {c.department_name}</p>
                                          <p><strong>Jurisdiction:</strong> {c.jurisdiction} • <strong>Availability:</strong> {c.availability_status}</p>
                                          <div className="flex flex-wrap gap-3 text-emerald-300">
                                            <span><strong>Workers:</strong> {c.available_workers} avail / {c.required_workers} req</span>
                                            <span><strong>Workload:</strong> {c.active_assignments}/{c.max_capacity} ({c.capacity_status})</span>
                                          </div>
                                          {c.recommendation_reasons?.length > 0 && (
                                            <p className="text-[10px] text-emerald-300/90">
                                              <strong>Why recommended:</strong> {c.recommendation_reasons.join(' • ')}
                                            </p>
                                          )}
                                        </div>
                                      </label>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {ineligible.length > 0 && (
                              <details className="rounded-lg border border-emerald-900/70 bg-[#071c12] p-3">
                                <summary className="cursor-pointer font-semibold text-amber-300">
                                  Ineligible / Blocked Team Leaders ({ineligible.length}) — Why Excluded
                                </summary>
                                <div className="mt-2 space-y-1.5 text-[11px]">
                                  {ineligible.map((c) => (
                                    <div key={`${c.team_id}-inel`} className="rounded border border-red-900/50 bg-red-950/20 p-2">
                                      <p className="font-semibold text-white">
                                        {c.leader_name} ({c.team_name}) — Workers: {c.available_workers}/{c.required_workers} • Workload: {c.active_assignments}/{c.max_capacity}
                                      </p>
                                      <p className="text-red-300">{c.failure_reasons.join(' | ')}</p>
                                    </div>
                                  ))}
                                </div>
                              </details>
                            )}
                          </div>
                        );
                      })()}

                      {hasAnyActiveAssignment && (
                        <div className="rounded-lg border border-amber-600/60 bg-amber-950/30 p-3">
                          <label className="flex items-center gap-2 font-semibold text-amber-200">
                            <input
                              type="checkbox"
                              checked={allowReassignStaff}
                              onChange={(e) => setAllowReassignStaff(e.target.checked)}
                              className="accent-amber-400"
                            />
                            Authorize reassignment (cancels current active task)
                          </label>
                          {allowReassignStaff && (
                            <input
                              type="text"
                              required
                              minLength={5}
                              className="input-field mt-2 text-xs"
                              placeholder="Mandatory audit reason for reassignment..."
                              value={reassignStaffReason}
                              onChange={(e) => setReassignStaffReason(e.target.value)}
                            />
                          )}
                        </div>
                      )}

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block font-medium text-emerald-100">
                            Verification Scope &amp; Instructions *
                          </label>
                          <textarea
                            rows={2}
                            required
                            className="input-field text-xs"
                            value={proceedReason}
                            onChange={(e) => setProceedReason(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="mb-1 block font-medium text-emerald-100">Target Date</label>
                          <input
                            type="date"
                            className="input-field text-xs"
                            value={proceedDeadline}
                            onChange={(e) => setProceedDeadline(e.target.value)}
                          />
                        </div>
                      </div>

                      {staffRecs?.workflow_a_team_leaders?.eligible?.length > 0 && (
                        <label className="flex items-center gap-2 font-medium text-emerald-200">
                          <input
                            type="checkbox"
                            checked={proceedConfirmed}
                            onChange={(e) => setProceedConfirmed(e.target.checked)}
                            className="accent-emerald-400"
                          />
                          Confirm Team Leader assignment and reserve required verification workers
                        </label>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="submit"
                          disabled={
                            submitting ||
                            !selectedLeaderKey ||
                            !proceedConfirmed ||
                            (staffRecs?.workflow_a_team_leaders?.eligible?.length || 0) === 0
                          }
                          className="btn-primary text-xs disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Confirm &amp; Assign Team Leader
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleProceedVerificationAssign(null, true)}
                          className="btn-secondary text-xs text-amber-200"
                        >
                          Save as Pending Assignment
                        </button>
                      </div>
                    </>
                  )}
                </form>
              )}

              {/* WORKFLOW B: REQUEST ADDITIONAL INFORMATION -> FIELD ENGINEER ENGINE */}
              {step1Panel === 'additional_info' && (
                <form
                  onSubmit={(e) => handleRequestAdditionalInfoAssign(e, false)}
                  className="mt-4 space-y-4 rounded-xl border border-sky-500/60 bg-[#04110b] p-4 text-xs"
                >
                  <div>
                    <h3 className="text-sm font-bold text-sky-300">
                      Workflow B: Request Additional Information — Eligible Field Engineer Assignment
                    </h3>
                    <p className="text-[11px] text-emerald-200/75">
                      Recommends active, approved Field Engineers matching the selected department, jurisdiction, availability &amp; workload capacity.
                    </p>
                  </div>

                  {renderDepartmentSelector('Field Engineer Department')}

                  {(() => {
                    const wfB = staffRecs?.workflow_b_field_engineers || {};
                    const eligible = wfB.eligible || [];
                    const ineligible = wfB.ineligible || [];
                    return (
                      <div className="space-y-3">
                        {eligible.length === 0 ? (
                          <div className="rounded-lg border border-amber-500/60 bg-amber-950/30 p-3 text-amber-100">
                            <p className="font-bold text-amber-300">No Eligible Field Engineer Available</p>
                            <p className="text-[11px]">
                              Review eligibility failure reasons below, or save as pending engineer assignment.
                            </p>
                          </div>
                        ) : (
                          <div className="grid gap-3 md:grid-cols-2">
                            {eligible.map((eng) => {
                              const selected = selectedInfoEngineerId === eng.engineer_id;
                              return (
                                <label
                                  key={eng.engineer_id}
                                  className={`cursor-pointer rounded-xl border p-3.5 transition ${
                                    selected
                                      ? 'border-sky-400 bg-sky-950/40 ring-1 ring-sky-400'
                                      : 'border-emerald-800/60 bg-[#071c12]'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                      <input
                                        type="radio"
                                        name="wfB-engineer"
                                        checked={selected}
                                        onChange={() => setSelectedInfoEngineerId(eng.engineer_id)}
                                        className="accent-sky-400"
                                      />
                                      <span className="font-bold text-white">{eng.full_name}</span>
                                    </div>
                                    {eng.is_recommended ? (
                                      <span className="rounded-full bg-sky-400/20 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                                        Recommended
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
                                        Eligible
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-2 space-y-1 text-[11px] text-emerald-100/85">
                                    <p><strong>Dept:</strong> {eng.department_name} • <strong>Jurisdiction:</strong> {eng.jurisdiction}</p>
                                    <p><strong>Availability:</strong> {eng.availability_status} • <strong>Workload:</strong> {eng.active_assignments}/{eng.max_capacity} ({eng.capacity_status})</p>
                                    {eng.recommendation_reasons?.length > 0 && (
                                      <p className="text-[10px] text-sky-300/90">
                                        <strong>Reason:</strong> {eng.recommendation_reasons.join(' • ')}
                                      </p>
                                    )}
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {ineligible.length > 0 && (
                          <details className="rounded-lg border border-emerald-900/70 bg-[#071c12] p-3">
                            <summary className="cursor-pointer font-semibold text-amber-300">
                              Ineligible Field Engineers ({ineligible.length}) — Exclusion Reasons
                            </summary>
                            <div className="mt-2 space-y-1.5 text-[11px]">
                              {ineligible.map((eng) => (
                                <div key={`${eng.engineer_id}-inel`} className="rounded border border-red-900/50 bg-red-950/20 p-2">
                                  <p className="font-semibold text-white">
                                    {eng.full_name} ({eng.role}) — Dept: {eng.department_name} • Workload: {eng.active_assignments}/{eng.max_capacity}
                                  </p>
                                  <p className="text-red-300">{eng.failure_reasons.join(' | ')}</p>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    );
                  })()}

                  {hasAnyActiveAssignment && (
                    <div className="space-y-2 rounded-lg border border-amber-500/60 bg-amber-950/30 p-3">
                      <label className="flex items-center gap-2 font-semibold text-amber-200">
                        <input
                          type="checkbox"
                          checked={allowReassignStaff}
                          onChange={(e) => setAllowReassignStaff(e.target.checked)}
                          className="accent-amber-400"
                        />
                        Existing active assignment detected — explicitly authorize reassignment
                      </label>
                      {allowReassignStaff && (
                        <input
                          type="text"
                          required
                          minLength={5}
                          className="input-field text-xs"
                          placeholder="Mandatory reassignment reason (min 5 chars)..."
                          value={reassignStaffReason}
                          onChange={(e) => setReassignStaffReason(e.target.value)}
                        />
                      )}
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-medium text-emerald-100">
                        Reason / Specific Additional Information Required *
                      </label>
                      <textarea
                        rows={2}
                        required
                        minLength={5}
                        className="input-field text-xs"
                        placeholder="Specify measurements, structural integrity checks, utility line photos, or site boundaries needed..."
                        value={requestedInfoDetails}
                        onChange={(e) => setRequestedInfoDetails(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-emerald-100">
                        Site Instructions for Field Engineer
                      </label>
                      <textarea
                        rows={2}
                        className="input-field text-xs"
                        placeholder="Optional directions, site hazards, contacts, or priority photos to capture..."
                        value={infoInstructions}
                        onChange={(e) => setInfoInstructions(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="max-w-xs">
                    <label className="mb-1 block font-medium text-emerald-100">Investigation Deadline</label>
                    <input
                      type="date"
                      className="input-field text-xs"
                      value={infoDeadline}
                      onChange={(e) => setInfoDeadline(e.target.value)}
                    />
                  </div>

                  {(staffRecs?.workflow_b_field_engineers?.eligible?.length || 0) > 0 && (
                    <label className="flex items-center gap-2 font-medium text-sky-200">
                      <input
                        type="checkbox"
                        checked={infoConfirmed}
                        onChange={(e) => setInfoConfirmed(e.target.checked)}
                        className="accent-sky-400"
                      />
                      Confirm Field Engineer assignment for additional information gathering
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        !selectedInfoEngineerId ||
                        !infoConfirmed ||
                        (hasAnyActiveAssignment && !allowReassignStaff) ||
                        (staffRecs?.workflow_b_field_engineers?.eligible?.length || 0) === 0
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      <HardHat className="h-3.5 w-3.5" />
                      Confirm &amp; Assign Field Engineer
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleRequestAdditionalInfoAssign(null, true)}
                      className="btn-secondary text-xs text-amber-200"
                    >
                      Save as Pending Assignment
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleVerifyComplaint('needs_info')}
                      className="ml-auto text-[11px] text-amber-300 underline"
                    >
                      Send clarification request to citizen instead
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}

        {/* 3. VERIFIED POTHOLE WORKFLOW: CHOOSE HOW TO RESOLVE THIS ISSUE */}
        {isVerified && isPothole && issue.status !== 'resolved' && (
          <div className="space-y-4 rounded-xl border border-emerald-600/70 bg-[#071c12] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-white">Choose How to Resolve This Issue</h2>
                <p className="text-xs text-emerald-200/80">
                  Complaint verified. Select one of the two official pothole resolution paths below.
                </p>
              </div>
              {hasAnyActiveAssignment && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/60 bg-amber-500/15 px-3 py-1 text-[11px] font-semibold text-amber-200">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Active Assignment In Progress
                </span>
              )}
            </div>

            {/* Exactly TWO Primary Action Cards */}
            <div className="grid gap-4 md:grid-cols-2">
              <div
                className={`flex flex-col justify-between rounded-xl border p-4 transition-all ${
                  activePathView === 'hire_repair_team'
                    ? 'border-emerald-400 bg-emerald-950/70 ring-1 ring-emerald-400'
                    : 'border-emerald-800/70 bg-[#04110b] hover:border-emerald-600'
                }`}
              >
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-400">
                      <Wrench className="h-5 w-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                        Option 1
                      </span>
                      <h3 className="text-sm font-bold text-white">HIRE A REPAIR TEAM</h3>
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs text-emerald-100/80">
                    Assign an approved external repair team to carry out the pothole repair.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleChooseOption('hire_repair_team')}
                  className="btn-primary mt-4 w-full text-xs"
                >
                  <Users className="h-4 w-4" />
                  Choose Repair Team
                </button>
              </div>

              <div
                className={`flex flex-col justify-between rounded-xl border p-4 transition-all ${
                  activePathView === 'field_engineer'
                    ? 'border-sky-400 bg-sky-950/35 ring-1 ring-sky-400'
                    : 'border-emerald-800/70 bg-[#04110b] hover:border-sky-600'
                }`}
              >
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400">
                      <HardHat className="h-5 w-5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                        Option 2
                      </span>
                      <h3 className="text-sm font-bold text-white">CHOOSE A FIELD ENGINEER</h3>
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs text-emerald-100/80">
                    Assign a government field engineer to inspect the pothole, prepare a technical report and recommend the repair method.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleChooseOption('field_engineer')}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow-sm hover:bg-sky-400"
                >
                  <HardHat className="h-4 w-4" />
                  Choose Field Engineer
                </button>
              </div>
            </div>

            {/* OPTION 1 PANEL: APPROVED EXTERNAL REPAIR TEAMS + REQUEST + QUOTATION */}
            {activePathView === 'hire_repair_team' && (
              <div className="space-y-4 rounded-xl border border-emerald-700/60 bg-[#04110b] p-4">
                <h3 className="text-sm font-bold text-emerald-300">
                  Approved External Repair Teams ({approvedExternalTeams.length})
                </h3>

                {/* Active Repair Request & Quotation Status */}
                {latestRepairReq && (
                  <div className="space-y-3 rounded-lg border border-emerald-700/70 bg-[#071c12] p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono font-bold text-emerald-400">{latestRepairReq.request_code}</span>
                        <span className="ml-2 font-semibold text-white">{latestRepairReq.team?.name}</span>
                      </div>
                      <StatusBadge status={latestRepairReq.status} />
                    </div>
                    <p className="text-emerald-100/85">
                      <strong>Scope:</strong> {latestRepairReq.scope_notes}
                    </p>
                    {latestRepairReq.team_response_note && (
                      <p className="text-emerald-200/80">
                        <strong>Team Response:</strong> {latestRepairReq.team_response_note}
                      </p>
                    )}

                    {/* Submitted Quotation Review */}
                    {latestRepairReq.status === 'quotation_submitted' && canAct && (
                      <div className="mt-2 space-y-3 rounded-lg border border-amber-500/60 bg-amber-950/20 p-3.5">
                        <p className="font-bold text-amber-300">Quotation Received — Government Review Required</p>
                        <div className="grid gap-2 sm:grid-cols-3">
                          <div>
                            <span className="text-emerald-300/70">Quoted Amount</span>
                            <p className="font-mono text-sm font-bold text-white">
                              ₹{Number(latestRepairReq.quoted_amount || 0).toLocaleString()}
                            </p>
                          </div>
                          <div>
                            <span className="text-emerald-300/70">Est. Duration</span>
                            <p className="font-semibold text-white">{latestRepairReq.estimated_duration_days} day(s)</p>
                          </div>
                          <div>
                            <span className="text-emerald-300/70">Proposed Method</span>
                            <p className="font-semibold text-white">{latestRepairReq.proposed_method}</p>
                          </div>
                        </div>
                        <p>
                          <strong>Materials Breakdown:</strong> {latestRepairReq.materials_breakdown}
                        </p>
                        {latestRepairReq.quotation_notes && (
                          <p>
                            <strong>Team Notes:</strong> {latestRepairReq.quotation_notes}
                          </p>
                        )}
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                              Review Notes / Rejection Reason
                            </label>
                            <input
                              type="text"
                              className="input-field text-xs"
                              placeholder="Approval remarks or reason if rejecting..."
                              value={quoteReviewNotes}
                              onChange={(e) => setQuoteReviewNotes(e.target.value)}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                              Work Order Target Completion Date
                            </label>
                            <input
                              type="date"
                              className="input-field text-xs"
                              value={quoteTargetDate}
                              onChange={(e) => setQuoteTargetDate(e.target.value)}
                            />
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleReviewQuotation(latestRepairReq.id, 'approve')}
                            className="btn-primary py-1.5 text-xs"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve Quotation &amp; Create Work Order
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleReviewQuotation(latestRepairReq.id, 'reject')}
                            className="btn-danger py-1.5 text-xs"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Reject Quotation
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Team Selection List & Send Request Form */}
                {canAct && (!activeRepairReq || allowReassignTeam) && (
                  <form onSubmit={handleSendRepairRequest} className="space-y-3">
                    {approvedExternalTeams.length === 0 ? (
                      <p className="rounded-lg border border-emerald-800/60 bg-[#071c12] p-4 text-xs text-emerald-200/75">
                        No approved external repair teams found yet. Approve teams under Role Approval or run migration 010 seed.
                      </p>
                    ) : (
                      <div className="grid gap-3 md:grid-cols-2">
                        {approvedExternalTeams.map((team) => {
                          const isSelected = selectedTeamId === team.id;
                          return (
                            <label
                              key={team.id}
                              className={`cursor-pointer rounded-xl border p-3.5 text-xs transition ${
                                isSelected
                                  ? 'border-emerald-400 bg-emerald-950/60 ring-1 ring-emerald-400'
                                  : 'border-emerald-800/60 bg-[#071c12] hover:border-emerald-600'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <input
                                    type="radio"
                                    name="repair-team"
                                    value={team.id}
                                    checked={isSelected}
                                    onChange={() => setSelectedTeamId(team.id)}
                                    className="accent-emerald-400"
                                  />
                                  <span className="font-bold text-white">{team.name}</span>
                                </div>
                                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                                  {team.approval_status}
                                </span>
                              </div>
                              <div className="mt-2 space-y-1 text-[11px] text-emerald-100/85">
                                <p>
                                  <strong>Expertise:</strong> {team.expertise || team.category}
                                </p>
                                <p>
                                  <strong>Service Area:</strong> {team.service_area || team.base_locality || 'Mangalore'}
                                </p>
                                <div className="flex flex-wrap items-center gap-3 pt-1 text-emerald-300">
                                  <span>
                                    <strong>Availability:</strong> <span className="capitalize">{team.status}</span>
                                  </span>
                                  <span>
                                    <strong>Workload:</strong> {team.active_workload ?? team.active_jobs_count ?? 0}/
                                    {team.capacity_jobs}
                                  </span>
                                  <span className="inline-flex items-center gap-0.5">
                                    <Star className="h-3 w-3 text-amber-400" />
                                    {Number(team.past_performance_score ?? 4.5).toFixed(1)} ({team.completed_jobs_count ?? 0} jobs)
                                  </span>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {hasAnyActiveAssignment && (
                      <div className="rounded-lg border border-amber-600/60 bg-amber-950/30 p-3 text-xs">
                        <label className="flex items-center gap-2 font-semibold text-amber-200">
                          <input
                            type="checkbox"
                            checked={allowReassignTeam}
                            onChange={(e) => setAllowReassignTeam(e.target.checked)}
                            className="accent-amber-400"
                          />
                          Authorize reassignment (supersedes current active assignment)
                        </label>
                        {allowReassignTeam && (
                          <input
                            type="text"
                            required
                            minLength={5}
                            className="input-field mt-2 text-xs"
                            placeholder="Mandatory audit reason for authorizing reassignment..."
                            value={reassignReasonTeam}
                            onChange={(e) => setReassignReasonTeam(e.target.value)}
                          />
                        )}
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-emerald-100">
                          Repair Scope &amp; Instructions *
                        </label>
                        <textarea
                          rows={2}
                          required
                          minLength={5}
                          className="input-field text-xs"
                          value={repairScopeNotes}
                          onChange={(e) => setRepairScopeNotes(e.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-emerald-100">
                            Target Completion Date
                          </label>
                          <input
                            type="date"
                            className="input-field text-xs"
                            value={repairTargetDate}
                            onChange={(e) => setRepairTargetDate(e.target.value)}
                          />
                        </div>
                        <label className="flex items-center gap-2 text-xs text-emerald-100">
                          <input
                            type="checkbox"
                            checked={quotationRequired}
                            onChange={(e) => setQuotationRequired(e.target.checked)}
                            className="accent-emerald-400"
                          />
                          Require quotation approval before issuing Work Order
                        </label>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={submitting || !selectedTeamId}
                      className="btn-primary text-xs"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send Repair Request to Selected Team
                    </button>
                  </form>
                )}

                {hasAnyActiveAssignment && !allowReassignTeam && canAct && activeRepairReq && (
                  <button
                    type="button"
                    onClick={() => setAllowReassignTeam(true)}
                    className="text-xs font-semibold text-amber-300 underline"
                  >
                    Need to switch teams? Authorize reassignment
                  </button>
                )}
              </div>
            )}

            {/* OPTION 2 PANEL: FIELD ENGINEER SELECTION + INSPECTION + GOV DECISION */}
            {activePathView === 'field_engineer' && (
              <div className="space-y-4 rounded-xl border border-sky-700/60 bg-[#04110b] p-4">
                <h3 className="text-sm font-bold text-sky-300">
                  Eligible Government Field Engineers ({eligibleEngineers.length})
                </h3>
                {renderDepartmentSelector('Field Engineer Department')}

                {/* Active / Submitted Inspection Status & Report */}
                {latestInspection && (
                  <div className="space-y-3 rounded-lg border border-sky-700/70 bg-[#071c12] p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-bold text-sky-300">
                        <FileCheck2 className="h-4 w-4" />
                        Technical Inspection Report — {latestInspection.inspector?.full_name || 'Field Engineer'}
                      </span>
                      <span className="rounded-full border border-sky-500/50 bg-sky-500/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-sky-200">
                        {latestInspection.government_review_status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                        <p className="font-semibold text-emerald-300">Site Observations</p>
                        <p className="mt-1 text-emerald-50">{latestInspection.physical_observations}</p>
                      </div>
                      <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                        <p className="font-semibold text-emerald-300">Recommended Repair Method</p>
                        <p className="mt-1 text-emerald-50">
                          {latestInspection.recommended_method || 'Not specified'}
                        </p>
                        {latestInspection.estimated_repair_cost != null && (
                          <p className="mt-1 text-amber-300">
                            Est. Cost: ₹{Number(latestInspection.estimated_repair_cost).toLocaleString()}
                            {latestInspection.estimated_duration_hours
                              ? ` • ${latestInspection.estimated_duration_hours} hrs`
                              : ''}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                        <p className="font-semibold text-emerald-300">Damage Measurements</p>
                        {latestInspection.damage_measurements &&
                        Object.keys(latestInspection.damage_measurements).length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-2">
                            {Object.entries(latestInspection.damage_measurements).map(([k, v]) =>
                              v ? (
                                <span key={k} className="rounded bg-emerald-900/60 px-2 py-0.5 font-mono text-[11px]">
                                  {k.replace(/_/g, ' ')}: {String(v)}
                                </span>
                              ) : null
                            )}
                          </div>
                        ) : (
                          <p className="mt-1 text-emerald-200/70">See observations</p>
                        )}
                      </div>
                      <div className="rounded border border-emerald-900/70 bg-[#04110b] p-2.5">
                        <p className="font-semibold text-amber-300">Safety Concerns Identified</p>
                        <p className="mt-1 text-emerald-50">
                          {latestInspection.safety_concerns || 'None explicitly flagged'}
                        </p>
                      </div>
                    </div>

                    {latestInspection.media_urls?.length > 0 && (
                      <div className="grid grid-cols-3 gap-2">
                        {latestInspection.media_urls.map((url, idx) => (
                          <img
                            key={idx}
                            src={url}
                            alt={`Inspection ${idx + 1}`}
                            className="h-24 w-full rounded object-cover"
                          />
                        ))}
                      </div>
                    )}

                    {/* Post-Inspection Government Decision */}
                    {pendingInspection?.id === latestInspection.id && canAct && (
                      <form
                        onSubmit={(e) => handlePostInspectionDecision(e, latestInspection.id)}
                        className="mt-3 space-y-3 rounded-lg border border-amber-500/60 bg-amber-950/20 p-3.5"
                      >
                        <p className="font-bold text-amber-300">
                          Government Post-Inspection Decision (Field engineer inspects only; authorize next action)
                        </p>
                        <div className="grid gap-2 sm:grid-cols-3">
                          {[
                            {
                              value: 'arrange_government_crew',
                              label: 'Arrange Government Repair Crew',
                              desc: 'Issue Work Order to an internal government crew',
                            },
                            {
                              value: 'hire_external_team',
                              label: 'Hire Approved External Team',
                              desc: 'Proceed to external repair team selection & quotation',
                            },
                            {
                              value: 'request_reinspection',
                              label: 'Request Re-Inspection / Info',
                              desc: 'Return to field engineer for follow-up details',
                            },
                          ].map((opt) => (
                            <label
                              key={opt.value}
                              className={`cursor-pointer rounded-lg border p-2.5 ${
                                postDecision === opt.value
                                  ? 'border-emerald-400 bg-emerald-950/70'
                                  : 'border-emerald-800/60 bg-[#04110b]'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 font-semibold text-white">
                                <input
                                  type="radio"
                                  name="post-inspection-decision"
                                  value={opt.value}
                                  checked={postDecision === opt.value}
                                  onChange={() => setPostDecision(opt.value)}
                                  className="accent-emerald-400"
                                />
                                {opt.label}
                              </div>
                              <p className="mt-1 text-[11px] text-emerald-200/75">{opt.desc}</p>
                            </label>
                          ))}
                        </div>

                        {postDecision === 'arrange_government_crew' && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                                Government Repair Crew
                              </label>
                              <select
                                className="input-field text-xs"
                                value={govCrewTeamId}
                                onChange={(e) => setGovCrewTeamId(e.target.value)}
                              >
                                <option value="">Select crew (or leave unassigned)...</option>
                                {governmentCrews.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name} ({t.status} • {t.active_workload ?? t.active_jobs_count}/{t.capacity_jobs})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                                Authorized Cost (INR)
                              </label>
                              <input
                                type="number"
                                className="input-field text-xs"
                                placeholder={String(latestInspection.estimated_repair_cost || 25000)}
                                value={govCrewEstCost}
                                onChange={(e) => setGovCrewEstCost(e.target.value)}
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                                Target Completion Date
                              </label>
                              <input
                                type="date"
                                className="input-field text-xs"
                                value={govCrewDate}
                                onChange={(e) => setGovCrewDate(e.target.value)}
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                                Required Equipment
                              </label>
                              <input
                                type="text"
                                className="input-field text-xs"
                                placeholder="e.g. Asphalt compactor, traffic cones"
                                value={govCrewEquip}
                                onChange={(e) => setGovCrewEquip(e.target.value)}
                              />
                            </div>
                          </div>
                        )}

                        {postDecision === 'request_reinspection' && (
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                              Assign Follow-up Engineer (optional — defaults to same engineer)
                            </label>
                            <select
                              className="input-field text-xs"
                              value={reinsEngId}
                              onChange={(e) => setReinsEngId(e.target.value)}
                            >
                              <option value="">Same Engineer ({latestInspection.inspector?.full_name})</option>
                              {eligibleEngineers.map((e) => (
                                <option key={e.engineer_id} value={e.engineer_id}>
                                  {e.full_name} ({e.jurisdiction} • {e.department_name})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-emerald-100">
                            Decision Notes {postDecision === 'request_reinspection' ? '*' : '(Optional)'}
                          </label>
                          <textarea
                            rows={2}
                            required={postDecision === 'request_reinspection'}
                            className="input-field text-xs"
                            placeholder="Record engineering authorization or follow-up instructions..."
                            value={postNotes}
                            onChange={(e) => setPostNotes(e.target.value)}
                          />
                        </div>

                        <button type="submit" disabled={submitting} className="btn-primary text-xs">
                          Confirm Official Decision
                        </button>
                      </form>
                    )}
                  </div>
                )}

                {activeVerificationReq && !latestInspection && (
                  <div className="rounded-lg border border-sky-700/60 bg-[#071c12] p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-sky-300">
                        {activeVerificationReq.request_code} — Assigned to {activeVerificationReq.engineer?.full_name}
                      </span>
                      <StatusBadge status={activeVerificationReq.status} />
                    </div>
                    <p className="mt-1 text-emerald-100/80">
                      Awaiting site visit and technical inspection report from field engineer.
                    </p>
                  </div>
                )}

                {/* Engineer Selection List & Assign Form */}
                {canAct && ((!activeVerificationReq && !pendingInspection) || allowReassignEng) && (
                  <form onSubmit={handleAssignEngineer} className="space-y-3">
                    {eligibleEngineers.length === 0 ? (
                      <div className="space-y-2 rounded-lg border border-amber-600/50 bg-amber-950/30 p-3.5 text-xs text-amber-100">
                        <p className="font-semibold text-amber-300">
                          No eligible Field Engineers match the selected department, jurisdiction, and capacity requirements.
                        </p>
                        {ineligibleEngineers.length > 0 && (
                          <div className="space-y-1 text-[11px] text-red-200">
                            {ineligibleEngineers.map((eng) => (
                              <p key={`${eng.engineer_id}-p2-inel`}>
                                • <strong>{eng.full_name}</strong> ({eng.department_name}): {eng.failure_reasons.join(' | ')}
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="grid gap-3 md:grid-cols-2">
                        {eligibleEngineers.map((eng) => {
                          const isSelected = selectedEngineerId === eng.engineer_id;
                          return (
                            <label
                              key={eng.engineer_id}
                              className={`cursor-pointer rounded-xl border p-3.5 text-xs transition ${
                                isSelected
                                  ? 'border-sky-400 bg-sky-950/40 ring-1 ring-sky-400'
                                  : 'border-emerald-800/60 bg-[#071c12] hover:border-sky-600'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <input
                                    type="radio"
                                    name="field-engineer"
                                    value={eng.engineer_id}
                                    checked={isSelected}
                                    onChange={() => setSelectedEngineerId(eng.engineer_id)}
                                    className="accent-sky-400"
                                  />
                                  <span className="font-bold text-white">{eng.full_name}</span>
                                </div>
                                <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                                  {eng.is_recommended ? 'Recommended' : eng.availability_status || 'available'}
                                </span>
                              </div>
                              <div className="mt-2 space-y-1 text-[11px] text-emerald-100/85">
                                <p>
                                  <strong>Department:</strong> {eng.department_name || 'Unassigned'}
                                </p>
                                <p>
                                  <strong>Jurisdiction:</strong> {eng.jurisdiction || 'Mangalore'}
                                </p>
                                <p>
                                  <strong>Expertise:</strong> {eng.expertise || 'Field Infrastructure Inspection'}
                                </p>
                                <div className="flex flex-wrap gap-3 pt-1 text-sky-300">
                                  <span>
                                    <strong>Workload:</strong> {eng.active_assignments ?? 0}/{eng.max_capacity ?? 4} ({eng.capacity_status})
                                  </span>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {hasAnyActiveAssignment && (
                      <div className="rounded-lg border border-amber-600/60 bg-amber-950/30 p-3 text-xs">
                        <label className="flex items-center gap-2 font-semibold text-amber-200">
                          <input
                            type="checkbox"
                            checked={allowReassignEng}
                            onChange={(e) => setAllowReassignEng(e.target.checked)}
                            className="accent-amber-400"
                          />
                          Authorize reassignment (supersedes current active assignment)
                        </label>
                        {allowReassignEng && (
                          <input
                            type="text"
                            required
                            minLength={5}
                            className="input-field mt-2 text-xs"
                            placeholder="Mandatory audit reason for authorizing reassignment..."
                            value={reassignReasonEng}
                            onChange={(e) => setReassignReasonEng(e.target.value)}
                          />
                        )}
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-emerald-100">
                          Inspection Purpose / Reason *
                        </label>
                        <input
                          type="text"
                          required
                          className="input-field text-xs"
                          value={engReason}
                          onChange={(e) => setEngReason(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-emerald-100">Inspection Deadline</label>
                        <input
                          type="date"
                          className="input-field text-xs"
                          value={engDeadline}
                          onChange={(e) => setEngDeadline(e.target.value)}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-emerald-100">
                        Site Instructions for Engineer
                      </label>
                      <textarea
                        rows={2}
                        className="input-field text-xs"
                        placeholder="Measure crater dimensions, check base saturation and traffic safety..."
                        value={engInstructions}
                        onChange={(e) => setEngInstructions(e.target.value)}
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={submitting || !selectedEngineerId}
                      className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      <HardHat className="h-4 w-4" />
                      Assign Field Engineer for Inspection
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        )}

        {/* 4. STANDARD (NON-POTHOLE) WORKFLOW OPTIONS */}
        {isVerified && !isPothole && issue.status !== 'resolved' && canAct && (
          <div className="space-y-4 rounded-xl border border-emerald-700/60 bg-[#071c12] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-white">Departmental Action &amp; Assignment</h2>
                <p className="text-xs text-emerald-200/75">
                  Standard municipal workflow for {issue.category?.name || 'this category'}.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setStdMode(stdMode === 'work_order' ? null : 'work_order')}
                  className="btn-primary py-1.5 text-xs"
                >
                  <Wrench className="h-3.5 w-3.5" />
                  Create Work Order / Assign Team
                </button>
                <button
                  type="button"
                  onClick={() => setStdMode(stdMode === 'field_verify' ? null : 'field_verify')}
                  className="btn-secondary py-1.5 text-xs"
                >
                  <HardHat className="h-3.5 w-3.5" />
                  Request Field Verification
                </button>
              </div>
            </div>

            {stdMode === 'work_order' && (
              <form onSubmit={handleStandardWorkOrder} className="space-y-3 rounded-lg border border-emerald-800/70 bg-[#04110b] p-4 text-xs">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-emerald-100">Maintenance Team</label>
                    <select className="input-field text-xs" value={stdTeamId} onChange={(e) => setStdTeamId(e.target.value)}>
                      <option value="">Select team...</option>
                      {teams.filter((t) => !t.is_suspended).map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-emerald-100">Est. Cost (INR)</label>
                    <input type="number" className="input-field text-xs" value={stdCost} onChange={(e) => setStdCost(e.target.value)} />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-emerald-100">Target Date</label>
                    <input type="date" className="input-field text-xs" value={stdDate} onChange={(e) => setStdDate(e.target.value)} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-emerald-100">Work Description / Instructions</label>
                  <textarea rows={2} className="input-field text-xs" value={stdNotes} onChange={(e) => setStdNotes(e.target.value)} />
                </div>
                <button type="submit" disabled={submitting} className="btn-primary text-xs">
                  Confirm &amp; Issue Work Order
                </button>
              </form>
            )}

            {stdMode === 'field_verify' && (
              <form onSubmit={handleAssignEngineer} className="space-y-3 rounded-lg border border-emerald-800/70 bg-[#04110b] p-4 text-xs">
                {renderDepartmentSelector('Field Engineer Department')}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-emerald-100">Field Engineer *</label>
                    <select
                      required
                      className="input-field text-xs"
                      value={selectedEngineerId}
                      onChange={(e) => setSelectedEngineerId(e.target.value)}
                    >
                      <option value="">
                        {eligibleEngineers.length === 0
                          ? 'No eligible engineers for selected department & location'
                          : 'Select eligible engineer...'}
                      </option>
                      {eligibleEngineers.map((e) => (
                        <option key={e.engineer_id} value={e.engineer_id}>
                          {e.full_name} — {e.department_name} ({e.jurisdiction} • {e.active_assignments}/{e.max_capacity})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-emerald-100">Reason *</label>
                    <input
                      type="text"
                      required
                      className="input-field text-xs"
                      value={engReason}
                      onChange={(e) => setEngReason(e.target.value)}
                    />
                  </div>
                </div>
                {ineligibleEngineers.length > 0 && (
                  <details className="rounded border border-emerald-900/70 bg-[#071c12] p-2.5 text-[11px]">
                    <summary className="cursor-pointer font-semibold text-amber-300">
                      Excluded Engineers ({ineligibleEngineers.length}) — Eligibility Reasons
                    </summary>
                    <div className="mt-1.5 space-y-1 text-red-300">
                      {ineligibleEngineers.map((eng) => (
                        <p key={`${eng.engineer_id}-std-inel`}>
                          <strong>{eng.full_name}</strong> ({eng.department_name}): {eng.failure_reasons.join(' | ')}
                        </p>
                      ))}
                    </div>
                  </details>
                )}
                <button
                  type="submit"
                  disabled={submitting || !selectedEngineerId || eligibleEngineers.length === 0}
                  className="btn-primary text-xs disabled:opacity-50"
                >
                  Send Field Verification Request
                </button>
              </form>
            )}
          </div>
        )}

        {/* 5. ACTIVE WORK ORDER PROGRESS & COMPLETION VERIFICATION */}
        {latestWorkOrder && (
          <div className="space-y-3 rounded-xl border border-emerald-700/60 bg-[#071c12] p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono font-bold text-emerald-400">{latestWorkOrder.work_order_code}</span>
                <span className="ml-2 font-semibold text-white">{latestWorkOrder.title}</span>
              </div>
              <StatusBadge status={latestWorkOrder.status} />
            </div>
            <p className="text-emerald-200/80">
              Assigned Team: <strong>{latestWorkOrder.assignments?.[0]?.team?.name || 'Pending crew'}</strong> •
              Budget: ₹{Number(latestWorkOrder.approved_budget || latestWorkOrder.estimated_cost || 0).toLocaleString()}
              {latestWorkOrder.target_completion_date ? ` • Due: ${latestWorkOrder.target_completion_date}` : ''}
            </p>

            {latestWorkOrder.progress?.length > 0 && (
              <div className="space-y-2">
                {latestWorkOrder.progress
                  .slice()
                  .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                  .map((p) => (
                    <div key={p.id} className="rounded-lg border border-emerald-900/70 bg-[#04110b] p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-emerald-300">Progress: {p.progress_percent}%</span>
                        <span className="text-[11px] text-emerald-300/60">
                          {new Date(p.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-emerald-50">{p.status_note}</p>
                      <div className="mt-2 grid gap-2 sm:grid-cols-3">
                        {p.before_media_urls?.[0] && (
                          <div>
                            <span className="text-[10px] text-emerald-300/70">Before Repair</span>
                            <img src={p.before_media_urls[0]} alt="Before" className="mt-0.5 h-24 w-full rounded object-cover" />
                          </div>
                        )}
                        {p.during_media_urls?.[0] && (
                          <div>
                            <span className="text-[10px] text-emerald-300/70">During Repair</span>
                            <img src={p.during_media_urls[0]} alt="During" className="mt-0.5 h-24 w-full rounded object-cover" />
                          </div>
                        )}
                        {p.after_media_urls?.[0] && (
                          <div>
                            <span className="text-[10px] text-emerald-300/70">After Repair</span>
                            <img src={p.after_media_urls[0]} alt="After" className="mt-0.5 h-24 w-full rounded object-cover" />
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            )}

            {['awaiting_government_approval', 'awaiting_repair_verification', 'work_submitted'].includes(
              latestWorkOrder.status
            ) &&
              canAct && (
                <form
                  onSubmit={(e) => handleVerifyWorkCompletion(e, latestWorkOrder.id)}
                  className="space-y-3 rounded-lg border border-amber-500/60 bg-amber-950/20 p-3.5"
                >
                  <p className="font-bold text-amber-300">
                    Verify Completion Evidence (Complaint resolves only after official approval)
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <select
                      className="input-field text-xs"
                      value={woDecision}
                      onChange={(e) => setWoDecision(e.target.value)}
                    >
                      <option value="approved_resolved">Approve Completion → Mark Complaint Resolved</option>
                      <option value="rejected_reopen">Reject Completion → Reopen for Rework</option>
                    </select>
                    <input
                      type="text"
                      required
                      minLength={5}
                      className="input-field text-xs"
                      placeholder="Verification remarks (min 5 characters)..."
                      value={woObs}
                      onChange={(e) => setWoObs(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className={woDecision === 'approved_resolved' ? 'btn-primary text-xs' : 'btn-danger text-xs'}
                  >
                    {woDecision === 'approved_resolved' ? 'Approve & Mark Resolved' : 'Reject & Reopen'}
                  </button>
                </form>
              )}
          </div>
        )}

        {/* STAFF VERIFICATION & ADDITIONAL-INFO TRACKING ON ORIGINAL REPORT */}
        {verificationRequests.length > 0 && (
          <div className="space-y-3 rounded-xl border border-emerald-700/60 bg-[#071c12] p-4 text-xs">
            <h2 className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-emerald-400">
              <FileCheck2 className="h-4 w-4" />
              Assigned Verification &amp; Additional-Info Tracking ({verificationRequests.length})
            </h2>
            <div className="space-y-2.5">
              {verificationRequests.map((vr) => (
                <div key={vr.id} className="rounded-lg border border-emerald-900/70 bg-[#04110b] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-emerald-400">{vr.request_code || vr.id.slice(0, 8)}</span>
                      <span className="ml-2 rounded bg-emerald-900/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-emerald-200">
                        {vr.assignment_kind === 'additional_info' ? 'Additional Info (Field Engineer)' : 'Team Verification'}
                      </span>
                      <span className="ml-2 font-semibold text-white">
                        {vr.team_leader?.full_name || vr.engineer?.full_name || 'Assigned Staff'}
                        {vr.team?.name ? ` • ${vr.team.name}` : ''}
                      </span>
                    </div>
                    <StatusBadge status={vr.status} />
                  </div>
                  {(vr.requested_info_details || vr.reason) && (
                    <p className="mt-1.5 text-amber-200">
                      <strong>Requested Info / Reason:</strong> {vr.requested_info_details || vr.reason}
                    </p>
                  )}
                  {vr.instructions && (
                    <p className="mt-1 text-emerald-100/85">
                      <strong>Instructions:</strong> {vr.instructions}
                    </p>
                  )}
                  {vr.deadline && (
                    <p className="mt-1 text-[11px] text-emerald-300/80">
                      <strong>Deadline:</strong> {vr.deadline}
                    </p>
                  )}
                  {vr.required_workers > 1 && (
                    <p className="mt-1 text-emerald-200/80">
                      <strong>Crew:</strong> {(vr.assigned_worker_ids || []).length} assigned / {vr.required_workers} required • Progress: {vr.progress_percent ?? 0}%
                    </p>
                  )}
                  {vr.findings_summary && (
                    <div className="mt-2 rounded border border-emerald-800/60 bg-emerald-950/30 p-2.5">
                      <p className="font-semibold text-emerald-300">Submitted Verification Findings</p>
                      <p className="mt-0.5 text-emerald-50">{vr.findings_summary}</p>
                      {vr.findings_media_urls?.length > 0 && (
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {vr.findings_media_urls.map((url, idx) => (
                            <img key={idx} src={url} alt={`Finding ${idx + 1}`} className="h-20 w-full rounded object-cover" />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {vr.inspection && (
                    <div className="mt-2 space-y-2 rounded border border-sky-800/60 bg-sky-950/25 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-semibold text-sky-300">
                          Field Engineer Report ({vr.inspection.government_review_status?.replace(/_/g, ' ') || 'pending verification'})
                        </p>
                        {vr.inspection.estimated_repair_cost != null && (
                          <span className="font-mono text-[11px] text-amber-300">
                            Est. Cost: ₹{Number(vr.inspection.estimated_repair_cost).toLocaleString()}
                          </span>
                        )}
                      </div>
                      <p className="text-emerald-50">
                        <strong>Observations:</strong> {vr.inspection.physical_observations}
                      </p>
                      {vr.inspection.recommended_method && (
                        <p className="text-emerald-100/85">
                          <strong>Recommended Method:</strong> {vr.inspection.recommended_method}
                        </p>
                      )}
                      {vr.inspection.safety_concerns && (
                        <p className="text-amber-200">
                          <strong>Safety Concerns:</strong> {vr.inspection.safety_concerns}
                        </p>
                      )}
                      {vr.inspection.media_urls?.length > 0 && (
                        <div className="grid grid-cols-3 gap-2">
                          {vr.inspection.media_urls.map((url, idx) => (
                            <img key={idx} src={url} alt={`Inspection evidence ${idx + 1}`} className="h-20 w-full rounded object-cover" />
                          ))}
                        </div>
                      )}
                      {vr.inspection.government_review_status === 'pending_verification' && canAct && (
                        <div className="mt-2 space-y-2 rounded border border-amber-500/50 bg-amber-950/25 p-2.5">
                          <p className="font-semibold text-amber-300">Review Field Engineer Findings</p>
                          <input
                            type="text"
                            className="input-field text-xs"
                            placeholder="Review notes or follow-up instructions (required if requesting more details or rejecting)..."
                            value={infoReviewNotes}
                            onChange={(e) => setInfoReviewNotes(e.target.value)}
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleReviewFieldInspection(vr.inspection.id, 'approve')}
                              className="btn-primary py-1.5 text-xs"
                            >
                              Approve Findings &amp; Verify Issue
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleReviewFieldInspection(vr.inspection.id, 'needs_info')}
                              className="btn-secondary py-1.5 text-xs text-amber-200"
                            >
                              Request Follow-Up Details
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleReviewFieldInspection(vr.inspection.id, 'reject')}
                              className="btn-danger py-1.5 text-xs"
                            >
                              Reject Report
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 6. AUDIT HISTORY */}
        {auditHistory.length > 0 && (
          <div className="rounded-xl border border-emerald-800/60 bg-[#071c12] p-4 text-xs">
            <h2 className="mb-2 flex items-center gap-1.5 font-bold uppercase tracking-wider text-emerald-400">
              <ScrollText className="h-4 w-4" />
              Decision &amp; Audit Trail ({auditHistory.length})
            </h2>
            <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
              {auditHistory.map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-900/60 bg-[#04110b] px-3 py-1.5"
                >
                  <div>
                    <span className="font-mono font-semibold text-emerald-300">{a.action}</span>
                    <span className="ml-2 text-emerald-100/80">
                      by {a.user_email || 'system'} ({a.user_role || 'system'})
                    </span>
                    {a.reason && <p className="text-[11px] text-emerald-200/70">Note: {a.reason}</p>}
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-300/60">
                    <Clock className="h-3 w-3" />
                    {new Date(a.created_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
