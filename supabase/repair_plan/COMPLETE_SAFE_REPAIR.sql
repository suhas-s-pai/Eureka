-- ============================================================================
-- Kudla Nirmaan: Idempotent Ordered Schema Repair & Catch-Up Script
-- Safely catches up live Supabase from (001 + 002 + 006 + 007 + 008 + 010_community)
-- through (003, 004, 005, 009, 010_pothole, 011, 012, 013, 014) WITHOUT
-- dropping tables, erasing existing rows, or removing community_verification states.
--
-- Execute in Supabase SQL Editor -> then run supabase/diagnostics/inspect_live_schema.sql
-- ============================================================================

-- ----------------------------------------------------------------------------
-- SECTION A: Migration 003 Catch-Up (team_members, field_verification_requests, columns)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS block_reason TEXT,
    ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS title TEXT;

ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.work_orders
    ADD COLUMN IF NOT EXISTS instructions TEXT,
    ADD COLUMN IF NOT EXISTS required_equipment TEXT,
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE TABLE IF NOT EXISTS public.team_members (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    team_id UUID NOT NULL REFERENCES public.maintenance_teams(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    role_in_team TEXT NOT NULL DEFAULT 'member' CHECK (role_in_team IN ('leader', 'member')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (team_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.field_verification_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    engineer_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    instructions TEXT,
    deadline DATE,
    status TEXT NOT NULL DEFAULT 'pending',
    inspection_id UUID REFERENCES public.inspections(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reward_configurations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    rule_key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    points INTEGER NOT NULL DEFAULT 10 CHECK (points >= 0),
    category_slug TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.reward_configurations (rule_key, label, points, category_slug) VALUES
    ('valid_accepted_report', 'Valid Accepted Report', 10, NULL),
    ('resolved_roads_potholes', 'Verified Resolved Pothole / Road Repair', 50, 'roads-potholes'),
    ('resolved_drainage', 'Verified Resolved Drainage Issue', 50, 'drainage-blockages'),
    ('resolved_streetlight', 'Verified Resolved Streetlight Issue', 40, 'streetlight-failures'),
    ('resolved_water_leak', 'Verified Resolved Water Leakage', 40, 'water-pipeline-leakage'),
    ('resolved_major_infra', 'Verified Major Infrastructure Issue', 75, 'damaged-bridges'),
    ('resolved_high_priority', 'High-Priority / Emergency Hazard Resolved', 100, NULL)
ON CONFLICT (rule_key) DO NOTHING;

ALTER TABLE public.reward_transactions
    ADD COLUMN IF NOT EXISTS rule_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_unique_report_rule
    ON public.reward_transactions (user_id, related_report_id, rule_key)
    WHERE related_report_id IS NOT NULL AND rule_key IS NOT NULL;

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_verification_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_configurations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Officials read team_members" ON public.team_members;
CREATE POLICY "Officials read team_members" ON public.team_members
    FOR SELECT USING (public.is_official());

DROP POLICY IF EXISTS "Public read reward_configurations" ON public.reward_configurations;
CREATE POLICY "Public read reward_configurations" ON public.reward_configurations
    FOR SELECT USING (TRUE);

-- ----------------------------------------------------------------------------
-- SECTION B: Migration 004 Catch-Up (maintenance_teams extensions, repair_team_applications)
-- ----------------------------------------------------------------------------
ALTER TABLE public.maintenance_teams
    ADD COLUMN IF NOT EXISTS leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS category TEXT,
    ADD COLUMN IF NOT EXISTS service_area TEXT,
    ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS suspension_reason TEXT;

CREATE SEQUENCE IF NOT EXISTS public.repair_app_seq START 1001;

CREATE TABLE IF NOT EXISTS public.repair_team_applications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    application_code TEXT NOT NULL UNIQUE DEFAULT ('RTA-' || nextval('public.repair_app_seq')::TEXT),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    team_name TEXT NOT NULL,
    team_category TEXT NOT NULL CHECK (
        team_category IN (
            'Road and Pothole Repair',
            'Drainage and Sewerage',
            'Streetlight and Electrical Maintenance',
            'Water Pipeline Maintenance',
            'Waste Management',
            'General Infrastructure Maintenance'
        )
    ),
    leader_name TEXT NOT NULL,
    contact_number TEXT NOT NULL,
    email TEXT NOT NULL,
    team_size INTEGER NOT NULL DEFAULT 1 CHECK (team_size >= 1),
    member_details TEXT,
    service_area TEXT NOT NULL,
    experience TEXT NOT NULL,
    description TEXT NOT NULL,
    document_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED')
    ),
    government_feedback TEXT,
    rejection_reason TEXT,
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    approved_team_id UUID REFERENCES public.maintenance_teams(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_team_app
    ON public.repair_team_applications (user_id)
    WHERE status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED');

DROP TRIGGER IF EXISTS trg_repair_team_apps_updated_at ON public.repair_team_applications;
CREATE TRIGGER trg_repair_team_apps_updated_at
    BEFORE UPDATE ON public.repair_team_applications
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.work_orders DROP CONSTRAINT IF EXISTS work_orders_status_check;
ALTER TABLE public.work_orders
    ADD CONSTRAINT work_orders_status_check CHECK (
        status IN (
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
            'approved',
            'completed',
            'resolved',
            'rejected',
            'rework_required',
            'reopened',
            'cancelled'
        )
    );

ALTER TABLE public.repair_team_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Citizens view own team applications" ON public.repair_team_applications;
CREATE POLICY "Citizens view own team applications" ON public.repair_team_applications
    FOR SELECT USING (auth.uid() = user_id OR public.get_my_role() IN ('government_admin', 'department_officer'));

DROP POLICY IF EXISTS "Citizens submit own pending team application" ON public.repair_team_applications;
CREATE POLICY "Citizens submit own pending team application" ON public.repair_team_applications
    FOR INSERT WITH CHECK (auth.uid() = user_id AND status = 'PENDING');

DROP POLICY IF EXISTS "Admins manage team applications" ON public.repair_team_applications;
CREATE POLICY "Admins manage team applications" ON public.repair_team_applications
    FOR UPDATE USING (public.get_my_role() IN ('government_admin', 'department_officer'));

-- ----------------------------------------------------------------------------
-- SECTION C: Migration 005 Catch-Up (Departments, Jurisdictions, Highways, Routing)
-- ----------------------------------------------------------------------------
ALTER TABLE public.departments
    ADD COLUMN IF NOT EXISTS parent_authority TEXT NOT NULL DEFAULT 'Mangaluru City Corporation',
    ADD COLUMN IF NOT EXISTS department_category TEXT NOT NULL DEFAULT 'other_infrastructure',
    ADD COLUMN IF NOT EXISTS infrastructure_categories TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS responsibilities TEXT,
    ADD COLUMN IF NOT EXISTS office_address TEXT,
    ADD COLUMN IF NOT EXISTS working_hours TEXT,
    ADD COLUMN IF NOT EXISTS escalation_authority TEXT,
    ADD COLUMN IF NOT EXISTS authorized_officers JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS associated_jurisdiction_ids UUID[] NOT NULL DEFAULT '{}';

ALTER TABLE public.jurisdictions DROP CONSTRAINT IF EXISTS jurisdictions_jurisdiction_type_check;
ALTER TABLE public.jurisdictions
    ADD CONSTRAINT jurisdictions_jurisdiction_type_check CHECK (
        jurisdiction_type IN ('ward', 'pvs', 'village', 'zone', 'highway_corridor', 'other_authority', 'port')
    );

ALTER TABLE public.jurisdictions
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS ward_number TEXT,
    ADD COLUMN IF NOT EXISTS boundary_geojson JSONB,
    ADD COLUMN IF NOT EXISTS boundary_version INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS data_source TEXT NOT NULL DEFAULT 'demonstration_approximation',
    ADD COLUMN IF NOT EXISTS official_verification_status TEXT NOT NULL DEFAULT 'pending_official_records',
    ADD COLUMN IF NOT EXISTS assigned_officer_name TEXT,
    ADD COLUMN IF NOT EXISTS assigned_officer_contact TEXT,
    ADD COLUMN IF NOT EXISTS responsible_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS infrastructure_categories TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS overlap_notes TEXT,
    ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.highway_corridors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    corridor_code TEXT NOT NULL UNIQUE,
    highway_category TEXT NOT NULL CHECK (highway_category IN ('national', 'state', 'major_district', 'other')),
    highway_number TEXT NOT NULL,
    official_name TEXT NOT NULL,
    start_location TEXT,
    end_location TEXT,
    alignment_geojson JSONB NOT NULL,
    buffer_meters INTEGER NOT NULL DEFAULT 80,
    maintaining_authority TEXT NOT NULL,
    maintenance_division TEXT,
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    contact_email TEXT,
    contact_phone TEXT,
    office_address TEXT,
    ownership_certainty TEXT NOT NULL DEFAULT 'mapped' CHECK (
        ownership_certainty IN ('mapped', 'uncertain', 'disputed')
    ),
    maintenance_history JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    data_source TEXT NOT NULL DEFAULT 'demonstration_approximation',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.department_jurisdiction_map (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE CASCADE,
    highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE CASCADE,
    role_note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT department_jurisdiction_target CHECK (
        (jurisdiction_id IS NOT NULL AND highway_corridor_id IS NULL)
        OR (jurisdiction_id IS NULL AND highway_corridor_id IS NOT NULL)
    )
);

CREATE TABLE IF NOT EXISTS public.routing_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    report_id UUID REFERENCES public.reports(id) ON DELETE SET NULL,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE SET NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    suggested_jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    suggested_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    suggested_highway_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    assigned_jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    assigned_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    assigned_highway_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    confidence NUMERIC(5,2) NOT NULL DEFAULT 0,
    requires_review BOOLEAN NOT NULL DEFAULT FALSE,
    overlap_detected BOOLEAN NOT NULL DEFAULT FALSE,
    near_boundary BOOLEAN NOT NULL DEFAULT FALSE,
    reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
    was_overridden BOOLEAN NOT NULL DEFAULT FALSE,
    override_reason TEXT,
    overridden_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.routing_records
    ADD COLUMN IF NOT EXISTS near_boundary BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS alternatives JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS was_overridden BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.jurisdiction_boundary_versions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE CASCADE,
    highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    geojson JSONB NOT NULL,
    data_source TEXT,
    change_note TEXT,
    changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.master_issues
    ADD COLUMN IF NOT EXISTS highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS routing_confidence NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS routing_requires_review BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS routing_notes TEXT;

ALTER TABLE public.highway_corridors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_jurisdiction_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jurisdiction_boundary_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routing_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read highway_corridors" ON public.highway_corridors;
CREATE POLICY "Public read highway_corridors" ON public.highway_corridors
    FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Admins manage highway_corridors" ON public.highway_corridors;
CREATE POLICY "Admins manage highway_corridors" ON public.highway_corridors
    FOR ALL USING (public.get_my_role() = 'government_admin');

DROP POLICY IF EXISTS "Public read department_jurisdiction_map" ON public.department_jurisdiction_map;
CREATE POLICY "Public read department_jurisdiction_map" ON public.department_jurisdiction_map
    FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "Admins manage department_jurisdiction_map" ON public.department_jurisdiction_map;
CREATE POLICY "Admins manage department_jurisdiction_map" ON public.department_jurisdiction_map
    FOR ALL USING (public.get_my_role() = 'government_admin');

DROP POLICY IF EXISTS "Officials read boundary versions" ON public.jurisdiction_boundary_versions;
CREATE POLICY "Officials read boundary versions" ON public.jurisdiction_boundary_versions
    FOR SELECT USING (public.is_official());

DROP POLICY IF EXISTS "Officials read routing_records" ON public.routing_records;
CREATE POLICY "Officials read routing_records" ON public.routing_records
    FOR SELECT USING (public.is_official());

-- ----------------------------------------------------------------------------
-- SECTION D: Migration 009 Catch-Up (Field Engineer Requests & Inspections)
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.inspection_req_seq START 1001;

ALTER TABLE public.field_verification_requests
    ADD COLUMN IF NOT EXISTS request_code TEXT UNIQUE DEFAULT ('INS-' || nextval('public.inspection_req_seq')::TEXT),
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS government_decision_reason TEXT;

ALTER TABLE public.inspections
    ADD COLUMN IF NOT EXISTS verification_request_id UUID REFERENCES public.field_verification_requests(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS actual_latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS actual_longitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reverse_geocoded_address TEXT,
    ADD COLUMN IF NOT EXISTS inspection_outcome TEXT CHECK (inspection_outcome IN ('issue_confirmed', 'issue_not_found')),
    ADD COLUMN IF NOT EXISTS government_review_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK (
        government_review_status IN ('pending_verification', 'approved', 'rejected', 'needs_info')
    ),
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS government_rejection_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_fvr_engineer_status ON public.field_verification_requests (engineer_id, status);
CREATE INDEX IF NOT EXISTS idx_inspections_request ON public.inspections (verification_request_id);
CREATE INDEX IF NOT EXISTS idx_inspections_gov_review ON public.inspections (government_review_status);

-- ----------------------------------------------------------------------------
-- SECTION E: Migration 010 (Pothole Workflows Merged Safely w/ 010_community) + 011 + 012
-- ----------------------------------------------------------------------------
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

ALTER TABLE public.maintenance_teams
    ADD COLUMN IF NOT EXISTS team_type TEXT NOT NULL DEFAULT 'government' CHECK (team_type IN ('government', 'external')),
    ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending', 'approved', 'rejected', 'suspended')),
    ADD COLUMN IF NOT EXISTS expertise TEXT,
    ADD COLUMN IF NOT EXISTS past_performance_score NUMERIC(4,2) DEFAULT 4.50,
    ADD COLUMN IF NOT EXISTS completed_jobs_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS expertise TEXT,
    ADD COLUMN IF NOT EXISTS assigned_jurisdiction TEXT,
    ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'available';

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

ALTER TABLE public.inspections
    ADD COLUMN IF NOT EXISTS damage_measurements JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS safety_concerns TEXT,
    ADD COLUMN IF NOT EXISTS government_decision TEXT CHECK (
        government_decision IN ('arrange_government_crew', 'hire_external_team', 'request_reinspection', 'rejected', 'pending')
    ),
    ADD COLUMN IF NOT EXISTS government_decision_notes TEXT,
    ADD COLUMN IF NOT EXISTS government_decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS government_decided_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_repair_requests_issue ON public.repair_requests (master_issue_id, status);
CREATE INDEX IF NOT EXISTS idx_repair_requests_team ON public.repair_requests (team_id, status);

DROP TRIGGER IF EXISTS trg_repair_requests_updated_at ON public.repair_requests;
CREATE TRIGGER trg_repair_requests_updated_at
    BEFORE UPDATE ON public.repair_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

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

DROP TRIGGER IF EXISTS trg_field_verification_requests_updated_at ON public.field_verification_requests;
CREATE TRIGGER trg_field_verification_requests_updated_at
    BEFORE UPDATE ON public.field_verification_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP POLICY IF EXISTS "Officials create verification requests" ON public.field_verification_requests;
CREATE POLICY "Officials create verification requests" ON public.field_verification_requests
    FOR INSERT
    TO authenticated
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));

DROP POLICY IF EXISTS "Engineers update own verification requests" ON public.field_verification_requests;
CREATE POLICY "Engineers update own verification requests" ON public.field_verification_requests
    FOR UPDATE
    TO authenticated
    USING (engineer_id = auth.uid() OR public.get_my_role() IN ('government_admin', 'department_officer'));

-- ----------------------------------------------------------------------------
-- SECTION F: Migration 011 + 012 + 013 + 014 Catch-Up
-- Note: After Sections A-E complete cleanly, run:
--   supabase/migrations/011_budget_expenditure_ledger.sql
--   supabase/migrations/012_atomic_confirmation_promotion.sql
--   supabase/migrations/013_fcm_device_tokens.sql
--   supabase/migrations/014_intelligent_staff_assignment.sql
-- OR execute them directly below, followed by GRANTs & PostgREST reload.
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.repair_req_seq, public.inspection_req_seq, public.repair_app_seq TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.field_verification_requests, public.inspections, public.repair_requests TO authenticated;
GRANT SELECT ON TABLE public.team_members, public.repair_team_applications TO authenticated;

NOTIFY pgrst, 'reload schema';
