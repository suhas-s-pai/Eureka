-- ============================================================================
-- KudlaNirmaan: Migration 010 - Pothole Complaint Assignment & Resolution Paths
-- Extends master_issues, maintenance_teams, profiles, inspections, work_orders,
-- work_progress, report_media, and adds repair_requests + quotation workflow.
-- ============================================================================

-- 1. Extend master_issues with official verification & execution path metadata
ALTER TABLE public.master_issues
    ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verification_notes TEXT,
    ADD COLUMN IF NOT EXISTS execution_path TEXT CHECK (
        execution_path IN ('hire_repair_team', 'field_engineer', 'government_crew', 'standard')
    ),
    ADD COLUMN IF NOT EXISTS execution_path_selected_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS execution_path_selected_at TIMESTAMPTZ;

ALTER TABLE public.master_issues DROP CONSTRAINT IF EXISTS master_issues_status_check;
ALTER TABLE public.master_issues
    ADD CONSTRAINT master_issues_status_check CHECK (
        status IN (
            'report_submitted',
            'community_verification',
            'under_analysis',
            'awaiting_verification',
            'verified',
            'prioritised',
            'awaiting_approval',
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
            'rejected_with_reason'
        )
    );

ALTER TABLE public.master_issues DROP CONSTRAINT IF EXISTS master_issues_verification_status_check;
ALTER TABLE public.master_issues
    ADD CONSTRAINT master_issues_verification_status_check CHECK (
        verification_status IN (
            'unverified',
            'community_verification',
            'community_supported',
            'community_verified',
            'urgent_verification_needed',
            'official_verified',
            'field_verified',
            'disputed',
            'rejected'
        )
    );

-- 2. Extend maintenance_teams to distinguish government crews vs approved external repair teams
ALTER TABLE public.maintenance_teams
    ADD COLUMN IF NOT EXISTS team_type TEXT NOT NULL DEFAULT 'government' CHECK (team_type IN ('government', 'external')),
    ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
    ADD COLUMN IF NOT EXISTS expertise TEXT,
    ADD COLUMN IF NOT EXISTS past_performance_score NUMERIC(4,2) DEFAULT 4.50,
    ADD COLUMN IF NOT EXISTS completed_jobs_count INTEGER NOT NULL DEFAULT 0;

UPDATE public.maintenance_teams
SET team_type = 'external',
    approval_status = CASE WHEN is_suspended THEN 'suspended' ELSE 'approved' END
WHERE leader_id IS NOT NULL;

UPDATE public.maintenance_teams
SET expertise = COALESCE(expertise, 'Pothole Patching, Carriageway Resurfacing & Rapid Road Repair'),
    completed_jobs_count = CASE WHEN completed_jobs_count = 0 THEN 14 ELSE completed_jobs_count END
WHERE id = '55555555-5555-5555-5555-555555555501';

UPDATE public.maintenance_teams
SET expertise = COALESCE(expertise, 'Hot-Mix Bituminous Paving, Edge Sealing & Structural Road Repair'),
    completed_jobs_count = CASE WHEN completed_jobs_count = 0 THEN 19 ELSE completed_jobs_count END
WHERE id = '55555555-5555-5555-5555-555555555502';

-- Seed approved external repair teams for Mangalore pothole contracts
INSERT INTO public.maintenance_teams (
    id, name, department_id, status, capacity_jobs, active_jobs_count,
    base_locality, service_area, category, contact_phone,
    team_type, approval_status, expertise, past_performance_score, completed_jobs_count
) VALUES
(
    '55555555-5555-5555-5555-555555555511',
    'Mangalore Pothole Rapid Contractors',
    '11111111-1111-1111-1111-111111111101',
    'available', 4, 1,
    'Hampankatta', 'Hampankatta, Kadri, Bejai, Kankanady',
    'Road and Pothole Repair', '+91-98451-22011',
    'external', 'approved',
    'Hot-mix asphalt patching, cold-mix monsoon pothole filling, milling & edge sealing',
    4.75, 28
),
(
    '55555555-5555-5555-5555-555555555512',
    'Karavali Bitumen & Road Solutions',
    '11111111-1111-1111-1111-111111111101',
    'available', 5, 2,
    'Surathkal', 'Surathkal, Derebail, Kavoor, Pumpwell, Ullal',
    'Road and Pothole Repair', '+91-98451-22012',
    'external', 'approved',
    'Heavy carriageway crater restoration, sub-base compaction, interlocking paver & bitumen repair',
    4.60, 21
)
ON CONFLICT (name) DO NOTHING;

-- 3. Extend profiles for Field Engineer metadata
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS expertise TEXT,
    ADD COLUMN IF NOT EXISTS assigned_jurisdiction TEXT,
    ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'available' CHECK (
        availability_status IN ('available', 'busy', 'on_site', 'on_leave')
    );

-- 4. Repair Requests & Quotations (Option 1: Hire a Repair Team)
CREATE SEQUENCE IF NOT EXISTS public.repair_req_seq START 1001;

CREATE TABLE IF NOT EXISTS public.repair_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    request_code TEXT NOT NULL UNIQUE DEFAULT ('RR-' || nextval('public.repair_req_seq')::TEXT),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    team_id UUID NOT NULL REFERENCES public.maintenance_teams(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    scope_notes TEXT NOT NULL,
    priority_note TEXT,
    target_date DATE,
    quotation_required BOOLEAN NOT NULL DEFAULT TRUE,
    status TEXT NOT NULL DEFAULT 'pending_team_response' CHECK (
        status IN (
            'pending_team_response',
            'accepted',
            'rejected_by_team',
            'quotation_submitted',
            'quotation_approved',
            'quotation_rejected',
            'work_order_created',
            'cancelled'
        )
    ),
    team_responded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    team_responded_at TIMESTAMPTZ,
    team_response_note TEXT,
    quoted_amount NUMERIC(12,2),
    estimated_duration_days INTEGER,
    proposed_method TEXT,
    materials_breakdown TEXT,
    quotation_notes TEXT,
    quotation_submitted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    quotation_submitted_at TIMESTAMPTZ,
    quotation_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    quotation_reviewed_at TIMESTAMPTZ,
    quotation_review_notes TEXT,
    work_order_id UUID REFERENCES public.work_orders(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_repair_requests_issue ON public.repair_requests (master_issue_id, status);
CREATE INDEX IF NOT EXISTS idx_repair_requests_team ON public.repair_requests (team_id, status);

DROP TRIGGER IF EXISTS trg_repair_requests_updated_at ON public.repair_requests;
CREATE TRIGGER trg_repair_requests_updated_at
    BEFORE UPDATE ON public.repair_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Extend work_orders, work_progress, report_media
ALTER TABLE public.work_orders
    ADD COLUMN IF NOT EXISTS repair_request_id UUID REFERENCES public.repair_requests(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS inspection_id UUID REFERENCES public.inspections(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assignment_mode TEXT NOT NULL DEFAULT 'standard' CHECK (
        assignment_mode IN ('external_repair_team', 'government_crew', 'field_engineer_recommended', 'standard')
    );

ALTER TABLE public.work_progress
    ADD COLUMN IF NOT EXISTS during_media_urls JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.report_media DROP CONSTRAINT IF EXISTS report_media_media_type_check;
ALTER TABLE public.report_media
    ADD CONSTRAINT report_media_media_type_check CHECK (
        media_type IN ('evidence', 'community_validation', 'inspection', 'before_repair', 'during_repair', 'after_repair')
    );

-- 6. Extend inspections with damage measurements, safety concerns & post-inspection government decision
ALTER TABLE public.inspections
    ADD COLUMN IF NOT EXISTS damage_measurements JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS safety_concerns TEXT,
    ADD COLUMN IF NOT EXISTS government_decision TEXT CHECK (
        government_decision IN ('arrange_government_crew', 'hire_external_team', 'request_reinspection', 'rejected', 'pending')
    ),
    ADD COLUMN IF NOT EXISTS government_decision_notes TEXT,
    ADD COLUMN IF NOT EXISTS government_decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS government_decided_at TIMESTAMPTZ;

-- 7. Grants & RLS for repair_requests
GRANT USAGE, SELECT ON SEQUENCE public.repair_req_seq TO authenticated, service_role;
GRANT ALL ON TABLE public.repair_requests TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.repair_requests TO authenticated;

ALTER TABLE public.repair_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Officials and assigned teams read repair_requests" ON public.repair_requests;
CREATE POLICY "Officials and assigned teams read repair_requests" ON public.repair_requests
    FOR SELECT
    TO authenticated
    USING (
        public.get_my_role() IN ('government_admin', 'department_officer', 'maintenance_supervisor', 'auditor')
        OR EXISTS (
            SELECT 1 FROM public.team_members tm
            WHERE tm.team_id = repair_requests.team_id AND tm.user_id = auth.uid()
        )
        OR EXISTS (
            SELECT 1 FROM public.maintenance_teams mt
            WHERE mt.id = repair_requests.team_id AND mt.leader_id = auth.uid()
        )
    );

DROP POLICY IF EXISTS "Officials create repair_requests" ON public.repair_requests;
CREATE POLICY "Officials create repair_requests" ON public.repair_requests
    FOR INSERT
    TO authenticated
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer', 'maintenance_supervisor'));

DROP POLICY IF EXISTS "Officials and assigned teams update repair_requests" ON public.repair_requests;
CREATE POLICY "Officials and assigned teams update repair_requests" ON public.repair_requests
    FOR UPDATE
    TO authenticated
    USING (
        public.get_my_role() IN ('government_admin', 'department_officer', 'maintenance_supervisor')
        OR EXISTS (
            SELECT 1 FROM public.team_members tm
            WHERE tm.team_id = repair_requests.team_id AND tm.user_id = auth.uid()
        )
        OR EXISTS (
            SELECT 1 FROM public.maintenance_teams mt
            WHERE mt.id = repair_requests.team_id AND mt.leader_id = auth.uid()
        )
    );
