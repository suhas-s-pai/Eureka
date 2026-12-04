-- ============================================================================
-- KudlaNirmaan: Migration 009 - Field Engineer Inspection Workflow & RLS
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.inspection_req_seq START 1001;

-- 1. Extend field_verification_requests with Inspection ID, workflow statuses, and gov review
ALTER TABLE public.field_verification_requests
    ADD COLUMN IF NOT EXISTS request_code TEXT UNIQUE DEFAULT ('INS-' || nextval('public.inspection_req_seq')::TEXT),
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS government_decision_reason TEXT;

ALTER TABLE public.field_verification_requests DROP CONSTRAINT IF EXISTS field_verification_requests_status_check;
ALTER TABLE public.field_verification_requests
    ADD CONSTRAINT field_verification_requests_status_check CHECK (
        status IN (
            'pending',
            'assigned',
            'in_progress',
            'in_review',
            'report_submitted',
            'completed',
            'approved',
            'rejected',
            'cancelled'
        )
    );

-- 2. Extend inspections with actual GPS evidence, outcome, and government verification status
ALTER TABLE public.inspections
    ADD COLUMN IF NOT EXISTS verification_request_id UUID REFERENCES public.field_verification_requests(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS actual_latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS actual_longitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reverse_geocoded_address TEXT,
    ADD COLUMN IF NOT EXISTS inspection_outcome TEXT CHECK (inspection_outcome IN ('issue_confirmed', 'issue_not_found')),
    ADD COLUMN IF NOT EXISTS government_review_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (
        government_review_status IN ('pending_verification', 'approved', 'rejected')
    ),
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS government_rejection_reason TEXT;

-- Indexes for fast engineer & government queries
CREATE INDEX IF NOT EXISTS idx_fvr_engineer_status ON public.field_verification_requests (engineer_id, status);
CREATE INDEX IF NOT EXISTS idx_inspections_request ON public.inspections (verification_request_id);
CREATE INDEX IF NOT EXISTS idx_inspections_gov_review ON public.inspections (government_review_status);

-- 3. Grants & strict RLS
GRANT USAGE, SELECT ON SEQUENCE public.inspection_req_seq TO authenticated, service_role;
GRANT ALL ON TABLE public.field_verification_requests, public.inspections TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.field_verification_requests, public.inspections TO authenticated;

ALTER TABLE public.field_verification_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspections ENABLE ROW LEVEL SECURITY;

-- Field Verification Requests RLS: Engineers see/update ONLY own assigned tasks; Gov Admins/Officers manage all
DROP POLICY IF EXISTS "Officials read verification requests" ON public.field_verification_requests;
CREATE POLICY "Read own or gov verification requests" ON public.field_verification_requests
    FOR SELECT
    TO authenticated
    USING (
        auth.uid() = engineer_id
        OR public.get_my_role() IN ('government_admin', 'department_officer', 'auditor')
    );

CREATE POLICY "Gov creates verification requests" ON public.field_verification_requests
    FOR INSERT
    TO authenticated
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));

CREATE POLICY "Engineer updates own task or gov reviews" ON public.field_verification_requests
    FOR UPDATE
    TO authenticated
    USING (
        auth.uid() = engineer_id
        OR public.get_my_role() IN ('government_admin', 'department_officer')
    );

-- Inspections RLS: Engineers read/insert ONLY own pending inspections; ONLY Gov reviews/approves
DROP POLICY IF EXISTS "Officials read inspections" ON public.inspections;
CREATE POLICY "Read own or gov inspections" ON public.inspections
    FOR SELECT
    TO authenticated
    USING (
        auth.uid() = inspector_id
        OR public.get_my_role() IN ('government_admin', 'department_officer', 'auditor')
    );

CREATE POLICY "Engineer inserts own pending inspection" ON public.inspections
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = inspector_id
        AND government_review_status = 'pending_verification'
    );

CREATE POLICY "Gov reviews inspections" ON public.inspections
    FOR UPDATE
    TO authenticated
    USING (public.get_my_role() IN ('government_admin', 'department_officer'));
