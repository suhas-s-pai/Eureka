-- ============================================================================
-- Kudla Nirmaan: Migration 016 - Corrective Idempotent Schema Catch-Up & Repair
-- ============================================================================
-- Safely repairs live databases missing 003, 004, 005, 009, 010_pothole, 011,
-- 012, 013, 014, and/or 015 (including partial runs & duplicate-prefix skips).
--
-- SAFETY GUARANTEES:
--   * Strictly additive / idempotent (ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS)
--   * NEVER drops tables, NEVER truncates or deletes existing citizen reports,
--     users, staff records, assignments, or notifications
--   * Preserves community_verification / community_verified statuses & triggers
--   * Refreshes PostgREST schema cache (NOTIFY pgrst, 'reload schema')
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Core Extensions & Prerequisite Column Catch-Up (003 / 004 / 010 / 014 / 015)
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS block_reason TEXT,
    ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS expertise TEXT,
    ADD COLUMN IF NOT EXISTS assigned_jurisdiction TEXT,
    ADD COLUMN IF NOT EXISTS availability_status TEXT NOT NULL DEFAULT 'available',
    ADD COLUMN IF NOT EXISTS assigned_jurisdiction_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS max_active_assignments INTEGER NOT NULL DEFAULT 5,
    ADD COLUMN IF NOT EXISTS active_assignments_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_availability_status_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_availability_status_check CHECK (
        availability_status IS NULL
        OR availability_status IN ('available', 'busy', 'unavailable', 'on_site', 'on_leave')
    );

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_max_active_assignments_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_max_active_assignments_check CHECK (
        max_active_assignments >= 1 AND max_active_assignments <= 50
    );

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_active_assignments_count_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_active_assignments_count_check CHECK (
        active_assignments_count >= 0
    );

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS title TEXT;

ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS event_key TEXT;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_type_check CHECK (
        type IN (
            'info',
            'verification',
            'community_verification_request',
            'community_verified',
            'government_forwarded',
            'nearby_alert',
            'repair',
            'emergency',
            'reward'
        )
    );

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_nearby_alert
    ON public.notifications (user_id, related_issue_id, type)
    WHERE type = 'nearby_alert' AND related_issue_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_user_issue_event
    ON public.notifications (user_id, related_issue_id, event_key)
    WHERE related_issue_id IS NOT NULL AND event_key IS NOT NULL;

ALTER TABLE public.reward_transactions
    ADD COLUMN IF NOT EXISTS rule_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_unique_report_rule
    ON public.reward_transactions (user_id, related_report_id, rule_key)
    WHERE related_report_id IS NOT NULL AND rule_key IS NOT NULL;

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

ALTER TABLE public.reward_configurations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Public read reward_configurations" ON public.reward_configurations;
CREATE POLICY "Public read reward_configurations" ON public.reward_configurations
    FOR SELECT USING (TRUE);

-- ----------------------------------------------------------------------------
-- 2. Departments, Jurisdictions, Highway Corridors & Routing Tables (005)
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

ALTER TABLE public.highway_corridors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_jurisdiction_map ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jurisdiction_boundary_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.routing_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read highway_corridors" ON public.highway_corridors;
CREATE POLICY "Public read highway_corridors" ON public.highway_corridors FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "Admins manage highway_corridors" ON public.highway_corridors;
CREATE POLICY "Admins manage highway_corridors" ON public.highway_corridors
    FOR ALL USING (public.get_my_role() = 'government_admin');

DROP POLICY IF EXISTS "Public read department_jurisdiction_map" ON public.department_jurisdiction_map;
CREATE POLICY "Public read department_jurisdiction_map" ON public.department_jurisdiction_map FOR SELECT USING (TRUE);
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
-- 3. Maintenance Teams, Team Members & Repair Team Applications (003 / 004 / 010 / 014)
-- ----------------------------------------------------------------------------
ALTER TABLE public.maintenance_teams
    ADD COLUMN IF NOT EXISTS leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS category TEXT,
    ADD COLUMN IF NOT EXISTS service_area TEXT,
    ADD COLUMN IF NOT EXISTS service_areas TEXT[] NOT NULL DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS suspension_reason TEXT,
    ADD COLUMN IF NOT EXISTS team_type TEXT NOT NULL DEFAULT 'government',
    ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS expertise TEXT,
    ADD COLUMN IF NOT EXISTS past_performance_score NUMERIC(4,2) DEFAULT 4.50,
    ADD COLUMN IF NOT EXISTS completed_jobs_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS required_min_workers INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public.maintenance_teams DROP CONSTRAINT IF EXISTS maintenance_teams_team_type_check;
ALTER TABLE public.maintenance_teams
    ADD CONSTRAINT maintenance_teams_team_type_check CHECK (team_type IN ('government', 'external'));

ALTER TABLE public.maintenance_teams DROP CONSTRAINT IF EXISTS maintenance_teams_approval_status_check;
ALTER TABLE public.maintenance_teams
    ADD CONSTRAINT maintenance_teams_approval_status_check CHECK (
        approval_status IN ('pending', 'approved', 'rejected', 'suspended')
    );

ALTER TABLE public.maintenance_teams DROP CONSTRAINT IF EXISTS maintenance_teams_required_min_workers_check;
ALTER TABLE public.maintenance_teams
    ADD CONSTRAINT maintenance_teams_required_min_workers_check CHECK (required_min_workers >= 1);

CREATE TABLE IF NOT EXISTS public.team_members (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    team_id UUID NOT NULL REFERENCES public.maintenance_teams(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    role_in_team TEXT NOT NULL DEFAULT 'member' CHECK (role_in_team IN ('leader', 'member')),
    status TEXT NOT NULL DEFAULT 'active',
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    skills TEXT[] NOT NULL DEFAULT '{}'::text[],
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (team_id, user_id)
);

ALTER TABLE public.team_members
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
    ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.team_members DROP CONSTRAINT IF EXISTS team_members_status_check;
ALTER TABLE public.team_members
    ADD CONSTRAINT team_members_status_check CHECK (status IN ('active', 'committed', 'on_leave', 'blocked'));

ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Officials read team_members" ON public.team_members;
CREATE POLICY "Officials read team_members" ON public.team_members
    FOR SELECT USING (public.is_official());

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

ALTER TABLE public.repair_team_applications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Citizens view own team applications" ON public.repair_team_applications;
CREATE POLICY "Citizens view own team applications" ON public.repair_team_applications
    FOR SELECT USING (auth.uid() = user_id OR public.get_my_role() IN ('government_admin', 'department_officer'));
DROP POLICY IF EXISTS "Citizens submit own pending team application" ON public.repair_team_applications;
CREATE POLICY "Citizens submit own pending team application" ON public.repair_team_applications
    FOR INSERT WITH CHECK (auth.uid() = user_id AND status = 'PENDING');
DROP POLICY IF EXISTS "Admins manage team applications" ON public.repair_team_applications;
CREATE POLICY "Admins manage team applications" ON public.repair_team_applications
    FOR UPDATE
    USING (public.get_my_role() IN ('government_admin', 'department_officer'))
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));

-- ----------------------------------------------------------------------------
-- 4. Master Issues, Field Verification Requests & Inspections (003 / 009 / 010 / 014)
-- ----------------------------------------------------------------------------
ALTER TABLE public.master_issues
    ADD COLUMN IF NOT EXISTS highway_corridor_id UUID REFERENCES public.highway_corridors(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS routing_confidence NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS routing_requires_review BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS routing_notes TEXT,
    ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verification_notes TEXT,
    ADD COLUMN IF NOT EXISTS execution_path TEXT,
    ADD COLUMN IF NOT EXISTS execution_path_selected_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS execution_path_selected_at TIMESTAMPTZ;

ALTER TABLE public.master_issues DROP CONSTRAINT IF EXISTS master_issues_execution_path_check;
ALTER TABLE public.master_issues
    ADD CONSTRAINT master_issues_execution_path_check CHECK (
        execution_path IS NULL
        OR execution_path IN ('hire_repair_team', 'field_engineer', 'government_crew', 'standard')
    );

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

CREATE SEQUENCE IF NOT EXISTS public.inspection_req_seq START 1001;

CREATE TABLE IF NOT EXISTS public.field_verification_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    request_code TEXT UNIQUE DEFAULT ('INS-' || nextval('public.inspection_req_seq')::TEXT),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    engineer_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
    assignment_kind TEXT NOT NULL DEFAULT 'verification',
    team_id UUID REFERENCES public.maintenance_teams(id) ON DELETE SET NULL,
    team_leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    required_workers INTEGER NOT NULL DEFAULT 1,
    assigned_worker_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    reason TEXT NOT NULL,
    requested_info_details TEXT,
    instructions TEXT,
    deadline DATE,
    status TEXT NOT NULL DEFAULT 'pending',
    progress_percent INTEGER NOT NULL DEFAULT 0,
    findings_summary TEXT,
    findings_media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    findings_latitude DOUBLE PRECISION,
    findings_longitude DOUBLE PRECISION,
    findings_gps_accuracy DOUBLE PRECISION,
    findings_submitted_at TIMESTAMPTZ,
    findings_submitted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    recommendation_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    capacity_reserved BOOLEAN NOT NULL DEFAULT FALSE,
    capacity_released_at TIMESTAMPTZ,
    inspection_id UUID REFERENCES public.inspections(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ,
    submitted_at TIMESTAMPTZ,
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    government_decision_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.field_verification_requests
    ALTER COLUMN engineer_id DROP NOT NULL;

ALTER TABLE public.field_verification_requests
    ADD COLUMN IF NOT EXISTS request_code TEXT UNIQUE DEFAULT ('INS-' || nextval('public.inspection_req_seq')::TEXT),
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS government_decision_reason TEXT,
    ADD COLUMN IF NOT EXISTS assignment_kind TEXT NOT NULL DEFAULT 'verification',
    ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES public.maintenance_teams(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS team_leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS required_workers INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS assigned_worker_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS requested_info_details TEXT,
    ADD COLUMN IF NOT EXISTS progress_percent INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS findings_summary TEXT,
    ADD COLUMN IF NOT EXISTS findings_media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS findings_latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS findings_longitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS findings_gps_accuracy DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS findings_submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS findings_submitted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS recommendation_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS capacity_reserved BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS capacity_released_at TIMESTAMPTZ;

ALTER TABLE public.field_verification_requests DROP CONSTRAINT IF EXISTS field_verification_requests_assignment_kind_check;
ALTER TABLE public.field_verification_requests
    ADD CONSTRAINT field_verification_requests_assignment_kind_check CHECK (
        assignment_kind IN ('verification', 'additional_info')
    );

ALTER TABLE public.field_verification_requests DROP CONSTRAINT IF EXISTS field_verification_requests_required_workers_check;
ALTER TABLE public.field_verification_requests
    ADD CONSTRAINT field_verification_requests_required_workers_check CHECK (required_workers >= 1);

ALTER TABLE public.field_verification_requests DROP CONSTRAINT IF EXISTS field_verification_requests_progress_percent_check;
ALTER TABLE public.field_verification_requests
    ADD CONSTRAINT field_verification_requests_progress_percent_check CHECK (progress_percent >= 0 AND progress_percent <= 100);

ALTER TABLE public.field_verification_requests DROP CONSTRAINT IF EXISTS field_verification_requests_status_check;
ALTER TABLE public.field_verification_requests
    ADD CONSTRAINT field_verification_requests_status_check CHECK (
        status IN (
            'pending',
            'assigned',
            'accepted',
            'in_progress',
            'in_review',
            'findings_submitted',
            'report_submitted',
            'completed',
            'approved',
            'rejected',
            'cancelled'
        )
    );

CREATE INDEX IF NOT EXISTS idx_fvr_engineer_status ON public.field_verification_requests (engineer_id, status);
CREATE INDEX IF NOT EXISTS idx_fvr_team_leader_status
    ON public.field_verification_requests (team_leader_id, status)
    WHERE team_leader_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_fvr_assigned_workers_gin
    ON public.field_verification_requests USING GIN (assigned_worker_ids);
CREATE INDEX IF NOT EXISTS idx_fvr_master_issue_kind
    ON public.field_verification_requests (master_issue_id, assignment_kind, status);

DROP TRIGGER IF EXISTS trg_field_verification_requests_updated_at ON public.field_verification_requests;
CREATE TRIGGER trg_field_verification_requests_updated_at
    BEFORE UPDATE ON public.field_verification_requests
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.field_verification_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Officials read verification requests" ON public.field_verification_requests;
DROP POLICY IF EXISTS "Read own or gov verification requests" ON public.field_verification_requests;
CREATE POLICY "Read own or gov verification requests" ON public.field_verification_requests
    FOR SELECT
    TO authenticated
    USING (
        auth.uid() = engineer_id
        OR auth.uid() = team_leader_id
        OR auth.uid() = ANY(assigned_worker_ids)
        OR public.get_my_role() IN ('government_admin', 'department_officer', 'auditor')
    );

DROP POLICY IF EXISTS "Officials create verification requests" ON public.field_verification_requests;
DROP POLICY IF EXISTS "Gov creates verification requests" ON public.field_verification_requests;
CREATE POLICY "Gov creates verification requests" ON public.field_verification_requests
    FOR INSERT
    TO authenticated
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));

DROP POLICY IF EXISTS "Engineer updates own task or gov reviews" ON public.field_verification_requests;
DROP POLICY IF EXISTS "Engineers update own verification requests" ON public.field_verification_requests;
DROP POLICY IF EXISTS "Assigned staff or gov updates verification requests" ON public.field_verification_requests;
CREATE POLICY "Assigned staff or gov updates verification requests" ON public.field_verification_requests
    FOR UPDATE
    TO authenticated
    USING (
        auth.uid() = engineer_id
        OR auth.uid() = team_leader_id
        OR public.get_my_role() IN ('government_admin', 'department_officer')
    )
    WITH CHECK (
        auth.uid() = engineer_id
        OR auth.uid() = team_leader_id
        OR public.get_my_role() IN ('government_admin', 'department_officer')
    );

-- Extend inspections safely (note: includes 'needs_info' for government_review_status!)
ALTER TABLE public.inspections
    ADD COLUMN IF NOT EXISTS verification_request_id UUID REFERENCES public.field_verification_requests(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS actual_latitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS actual_longitude DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS reverse_geocoded_address TEXT,
    ADD COLUMN IF NOT EXISTS inspection_outcome TEXT,
    ADD COLUMN IF NOT EXISTS government_review_status TEXT NOT NULL DEFAULT 'pending_verification',
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS government_rejection_reason TEXT,
    ADD COLUMN IF NOT EXISTS damage_measurements JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS safety_concerns TEXT,
    ADD COLUMN IF NOT EXISTS government_decision TEXT,
    ADD COLUMN IF NOT EXISTS government_decision_notes TEXT,
    ADD COLUMN IF NOT EXISTS government_decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS government_decided_at TIMESTAMPTZ;

ALTER TABLE public.inspections DROP CONSTRAINT IF EXISTS inspections_inspection_outcome_check;
ALTER TABLE public.inspections
    ADD CONSTRAINT inspections_inspection_outcome_check CHECK (
        inspection_outcome IS NULL OR inspection_outcome IN ('issue_confirmed', 'issue_not_found')
    );

ALTER TABLE public.inspections DROP CONSTRAINT IF EXISTS inspections_government_review_status_check;
ALTER TABLE public.inspections
    ADD CONSTRAINT inspections_government_review_status_check CHECK (
        government_review_status IN ('pending_verification', 'approved', 'rejected', 'needs_info')
    );

ALTER TABLE public.inspections DROP CONSTRAINT IF EXISTS inspections_government_decision_check;
ALTER TABLE public.inspections
    ADD CONSTRAINT inspections_government_decision_check CHECK (
        government_decision IS NULL
        OR government_decision IN ('arrange_government_crew', 'hire_external_team', 'request_reinspection', 'rejected', 'pending')
    );

CREATE INDEX IF NOT EXISTS idx_inspections_request ON public.inspections (verification_request_id);
CREATE INDEX IF NOT EXISTS idx_inspections_gov_review ON public.inspections (government_review_status);

ALTER TABLE public.inspections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Officials read inspections" ON public.inspections;
DROP POLICY IF EXISTS "Read own or gov inspections" ON public.inspections;
CREATE POLICY "Read own or gov inspections" ON public.inspections
    FOR SELECT
    TO authenticated
    USING (
        auth.uid() = inspector_id
        OR public.get_my_role() IN ('government_admin', 'department_officer', 'auditor')
    );

DROP POLICY IF EXISTS "Engineer inserts own pending inspection" ON public.inspections;
CREATE POLICY "Engineer inserts own pending inspection" ON public.inspections
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = inspector_id
        AND government_review_status = 'pending_verification'
    );

DROP POLICY IF EXISTS "Gov reviews inspections" ON public.inspections;
CREATE POLICY "Gov reviews inspections" ON public.inspections
    FOR UPDATE
    TO authenticated
    USING (public.get_my_role() IN ('government_admin', 'department_officer'))
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));

-- ----------------------------------------------------------------------------
-- 5. Repair Requests, Work Orders, Budgets & Expenditures (010 / 011)
-- ----------------------------------------------------------------------------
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

ALTER TABLE public.work_orders
    ADD COLUMN IF NOT EXISTS instructions TEXT,
    ADD COLUMN IF NOT EXISTS required_equipment TEXT,
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
    ADD COLUMN IF NOT EXISTS repair_request_id UUID REFERENCES public.repair_requests(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS inspection_id UUID REFERENCES public.inspections(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS assignment_mode TEXT NOT NULL DEFAULT 'standard';

ALTER TABLE public.work_orders DROP CONSTRAINT IF EXISTS work_orders_assignment_mode_check;
ALTER TABLE public.work_orders
    ADD CONSTRAINT work_orders_assignment_mode_check CHECK (
        assignment_mode IN ('external_repair_team', 'government_crew', 'field_engineer_recommended', 'standard')
    );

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

ALTER TABLE public.work_progress
    ADD COLUMN IF NOT EXISTS during_media_urls JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.report_media DROP CONSTRAINT IF EXISTS report_media_media_type_check;
ALTER TABLE public.report_media
    ADD CONSTRAINT report_media_media_type_check CHECK (
        media_type IN ('evidence', 'community_validation', 'inspection', 'before_repair', 'during_repair', 'after_repair')
    );

ALTER TABLE public.budgets
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS managed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

DROP TRIGGER IF EXISTS trg_budgets_updated_at ON public.budgets;
CREATE TRIGGER trg_budgets_updated_at
    BEFORE UPDATE ON public.budgets
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Officials read budgets" ON public.budgets;
CREATE POLICY "Officials read budgets" ON public.budgets
    FOR SELECT TO authenticated USING (public.is_official());
DROP POLICY IF EXISTS "Admins manage budgets" ON public.budgets;
CREATE POLICY "Admins manage budgets" ON public.budgets
    FOR ALL TO authenticated
    USING (public.get_my_role() = 'government_admin')
    WITH CHECK (public.get_my_role() = 'government_admin');

CREATE SEQUENCE IF NOT EXISTS public.expenditure_seq START 3001;

CREATE TABLE IF NOT EXISTS public.maintenance_expenditures (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    voucher_code TEXT NOT NULL UNIQUE DEFAULT ('EXP-' || nextval('public.expenditure_seq')::TEXT),
    budget_id UUID NOT NULL REFERENCES public.budgets(id) ON DELETE RESTRICT,
    department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
    work_order_id UUID REFERENCES public.work_orders(id) ON DELETE SET NULL,
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE SET NULL,
    fiscal_year TEXT NOT NULL DEFAULT '2026-27',
    approval_status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
        approval_status IN ('pending_approval', 'approved', 'paid', 'rejected')
    ),
    approved_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (approved_amount >= 0),
    paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    payment_reference TEXT,
    expenditure_date DATE NOT NULL DEFAULT CURRENT_DATE,
    description TEXT NOT NULL,
    recorded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    paid_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_paid_not_exceeding_approved CHECK (
        approval_status <> 'paid' OR paid_amount <= approved_amount OR approved_amount = 0
    )
);

CREATE INDEX IF NOT EXISTS idx_maint_exp_budget_fy ON public.maintenance_expenditures (budget_id, fiscal_year);
CREATE INDEX IF NOT EXISTS idx_maint_exp_dept ON public.maintenance_expenditures (department_id, fiscal_year);
CREATE INDEX IF NOT EXISTS idx_maint_exp_wo ON public.maintenance_expenditures (work_order_id);
CREATE INDEX IF NOT EXISTS idx_maint_exp_cat ON public.maintenance_expenditures (category_id);
CREATE INDEX IF NOT EXISTS idx_maint_exp_date ON public.maintenance_expenditures (expenditure_date DESC);
CREATE INDEX IF NOT EXISTS idx_maint_exp_status ON public.maintenance_expenditures (approval_status);

DROP TRIGGER IF EXISTS trg_maint_exp_updated_at ON public.maintenance_expenditures;
CREATE TRIGGER trg_maint_exp_updated_at
    BEFORE UPDATE ON public.maintenance_expenditures
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.maintenance_expenditures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Officials read maintenance expenditures" ON public.maintenance_expenditures;
CREATE POLICY "Officials read maintenance expenditures" ON public.maintenance_expenditures
    FOR SELECT TO authenticated
    USING (public.get_my_role() IN ('government_admin', 'department_officer', 'auditor', 'maintenance_supervisor'));
DROP POLICY IF EXISTS "Authorized officers record pending expenditures" ON public.maintenance_expenditures;
CREATE POLICY "Authorized officers record pending expenditures" ON public.maintenance_expenditures
    FOR INSERT TO authenticated
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer') AND auth.uid() = recorded_by);
DROP POLICY IF EXISTS "Admins approve or record payment on expenditures" ON public.maintenance_expenditures;
CREATE POLICY "Admins approve or record payment on expenditures" ON public.maintenance_expenditures
    FOR UPDATE TO authenticated
    USING (public.get_my_role() IN ('government_admin', 'department_officer'))
    WITH CHECK (public.get_my_role() IN ('government_admin', 'department_officer'));

-- ----------------------------------------------------------------------------
-- 6. FCM Device Tokens, Delivery Logs & Followed Locations Cap (013 / 015)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.device_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    fcm_token TEXT NOT NULL UNIQUE,
    platform TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'web', 'ios')),
    app_package_id TEXT DEFAULT 'kudla.eureka.com',
    device_id TEXT,
    device_name TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    deactivated_reason TEXT,
    deactivated_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_user_active
    ON public.device_tokens (user_id, is_active, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_tokens_device_id
    ON public.device_tokens (user_id, device_id)
    WHERE device_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_device_tokens_updated_at ON public.device_tokens;
CREATE TRIGGER trg_device_tokens_updated_at
    BEFORE UPDATE ON public.device_tokens
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users select own device tokens" ON public.device_tokens;
CREATE POLICY "Users select own device tokens" ON public.device_tokens FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users insert own device tokens" ON public.device_tokens;
CREATE POLICY "Users insert own device tokens" ON public.device_tokens FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users update own device tokens" ON public.device_tokens;
CREATE POLICY "Users update own device tokens" ON public.device_tokens
    FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users delete own device tokens" ON public.device_tokens;
CREATE POLICY "Users delete own device tokens" ON public.device_tokens FOR DELETE USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.fcm_delivery_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    notification_id UUID REFERENCES public.notifications(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    device_token_id UUID REFERENCES public.device_tokens(id) ON DELETE SET NULL,
    fcm_token_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped_unconfigured', 'invalid_token')),
    fcm_message_id TEXT,
    error_code TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fcm_delivery_logs_notification ON public.fcm_delivery_logs (notification_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_fcm_delivery_unique_sent
    ON public.fcm_delivery_logs (notification_id, fcm_token_hash)
    WHERE notification_id IS NOT NULL AND status = 'sent';

ALTER TABLE public.fcm_delivery_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users view own fcm delivery status" ON public.fcm_delivery_logs;
CREATE POLICY "Users view own fcm delivery status" ON public.fcm_delivery_logs
    FOR SELECT USING (auth.uid() = user_id OR public.get_my_role() = 'government_admin');

ALTER TABLE public.followed_locations
    ADD COLUMN IF NOT EXISTS address TEXT,
    ADD COLUMN IF NOT EXISTS location_geog GEOGRAPHY(POINT, 4326),
    ADD COLUMN IF NOT EXISTS notify_new_issues BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_repairs BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

UPDATE public.followed_locations
SET radius_meters = 1000
WHERE radius_meters IS NULL OR radius_meters <= 0 OR radius_meters > 1000;

ALTER TABLE public.followed_locations DROP CONSTRAINT IF EXISTS followed_locations_radius_max_1000_check;
ALTER TABLE public.followed_locations
    ADD CONSTRAINT followed_locations_radius_max_1000_check CHECK (radius_meters > 0 AND radius_meters <= 1000);

UPDATE public.followed_locations
SET location_geog = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
WHERE location_geog IS NULL AND latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_followed_locations_geog ON public.followed_locations USING GIST (location_geog);
CREATE INDEX IF NOT EXISTS idx_followed_locations_user ON public.followed_locations (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_followed_locations_geog ON public.followed_locations;
CREATE TRIGGER trg_followed_locations_geog
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.followed_locations
    FOR EACH ROW EXECUTE FUNCTION public.sync_geog_point();

DROP TRIGGER IF EXISTS trg_followed_locations_updated_at ON public.followed_locations;
CREATE TRIGGER trg_followed_locations_updated_at
    BEFORE UPDATE ON public.followed_locations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.followed_locations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own followed locations" ON public.followed_locations;
DROP POLICY IF EXISTS "Users select own followed locations" ON public.followed_locations;
CREATE POLICY "Users select own followed locations" ON public.followed_locations
    FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users insert own followed locations" ON public.followed_locations;
CREATE POLICY "Users insert own followed locations" ON public.followed_locations
    FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id AND radius_meters > 0 AND radius_meters <= 1000);
DROP POLICY IF EXISTS "Users update own followed locations" ON public.followed_locations;
CREATE POLICY "Users update own followed locations" ON public.followed_locations
    FOR UPDATE TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id AND radius_meters > 0 AND radius_meters <= 1000);
DROP POLICY IF EXISTS "Users delete own followed locations" ON public.followed_locations;
CREATE POLICY "Users delete own followed locations" ON public.followed_locations
    FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 7. Backend-Only Transactional & Proximity RPCs (012 / 014 / 015)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.promote_master_issue_if_confirmed(
    p_master_issue_id UUID,
    p_promoted_at TIMESTAMPTZ DEFAULT NOW()
)
RETURNS TABLE (
    promoted BOOLEAN,
    already_forwarded BOOLEAN,
    distinct_citizen_count INTEGER,
    master_status TEXT
) AS $$
DECLARE
    v_master RECORD;
    v_distinct_count INTEGER := 0;
BEGIN
    SELECT id, status, forwarded_to_government_at
    INTO v_master
    FROM public.master_issues
    WHERE id = p_master_issue_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Master issue % not found', p_master_issue_id USING ERRCODE = 'P0002';
    END IF;

    SELECT COUNT(DISTINCT r.reporter_id)::INTEGER
    INTO v_distinct_count
    FROM public.reports r
    WHERE r.master_issue_id = p_master_issue_id
      AND r.reporter_id IS NOT NULL;

    IF v_master.status <> 'community_verification' THEN
        RETURN QUERY SELECT
            FALSE,
            (v_master.forwarded_to_government_at IS NOT NULL OR v_master.status <> 'community_verification'),
            v_distinct_count,
            v_master.status;
        RETURN;
    END IF;

    IF v_distinct_count < 2 THEN
        RETURN QUERY SELECT FALSE, FALSE, v_distinct_count, v_master.status;
        RETURN;
    END IF;

    UPDATE public.master_issues
    SET
        status = 'under_analysis',
        verification_status = 'unverified',
        community_verified_at = COALESCE(community_verified_at, p_promoted_at),
        forwarded_to_government_at = COALESCE(forwarded_to_government_at, p_promoted_at),
        updated_at = NOW()
    WHERE id = p_master_issue_id
      AND status = 'community_verification';

    UPDATE public.reports
    SET status = 'under_analysis', updated_at = NOW()
    WHERE master_issue_id = p_master_issue_id
      AND status = 'community_verification';

    RETURN QUERY SELECT TRUE, TRUE, v_distinct_count, 'under_analysis'::TEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.promote_master_issue_if_confirmed(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_master_issue_if_confirmed(UUID, TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.release_staff_assignment_capacity_atomic(
    p_request_id UUID
)
RETURNS TABLE (
    released BOOLEAN,
    message TEXT
) AS $$
DECLARE
    v_req RECORD;
    v_staff_id UUID;
BEGIN
    SELECT *
    INTO v_req
    FROM public.field_verification_requests
    WHERE id = p_request_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Verification request not found';
        RETURN;
    END IF;

    IF NOT COALESCE(v_req.capacity_reserved, FALSE) OR v_req.capacity_released_at IS NOT NULL THEN
        RETURN QUERY SELECT FALSE, 'Capacity already released or was not reserved';
        RETURN;
    END IF;

    UPDATE public.field_verification_requests
    SET capacity_reserved = FALSE,
        capacity_released_at = NOW()
    WHERE id = p_request_id;

    v_staff_id := COALESCE(v_req.team_leader_id, v_req.engineer_id);
    IF v_staff_id IS NOT NULL THEN
        UPDATE public.profiles
        SET active_assignments_count = GREATEST(0, COALESCE(active_assignments_count, 0) - 1)
        WHERE id = v_staff_id;
    END IF;

    IF v_req.team_id IS NOT NULL THEN
        UPDATE public.maintenance_teams
        SET active_jobs_count = GREATEST(0, COALESCE(active_jobs_count, 0) - 1)
        WHERE id = v_req.team_id;

        IF v_req.assigned_worker_ids IS NOT NULL AND array_length(v_req.assigned_worker_ids, 1) > 0 THEN
            UPDATE public.team_members
            SET status = 'active'
            WHERE team_id = v_req.team_id
              AND user_id = ANY(v_req.assigned_worker_ids)
              AND status = 'committed';
        END IF;
    END IF;

    RETURN QUERY SELECT TRUE, 'Released reserved staff and team capacity';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.release_staff_assignment_capacity_atomic(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_staff_assignment_capacity_atomic(UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.assign_team_leader_verification_atomic(
    p_master_issue_id UUID,
    p_requested_by UUID,
    p_team_id UUID,
    p_team_leader_id UUID,
    p_required_workers INTEGER,
    p_assigned_worker_ids UUID[],
    p_reason TEXT,
    p_instructions TEXT DEFAULT NULL,
    p_deadline DATE DEFAULT NULL,
    p_allow_reassignment BOOLEAN DEFAULT FALSE,
    p_reassignment_reason TEXT DEFAULT NULL,
    p_recommendation_snapshot JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (
    allowed BOOLEAN,
    reason TEXT,
    request_id UUID,
    request_code TEXT,
    reserved_worker_ids UUID[]
) AS $$
DECLARE
    v_issue RECORD;
    v_cat RECORD;
    v_juris RECORD;
    v_leader RECORD;
    v_team RECORD;
    v_target_dept UUID;
    v_team_dept UUID;
    v_active_wo_cnt INTEGER := 0;
    v_active_rr_cnt INTEGER := 0;
    v_active_leader_cnt INTEGER := 0;
    v_active_team_cnt INTEGER := 0;
    v_conflict_ids UUID[];
    v_conflict_same_team_cnt INTEGER := 0;
    v_cid UUID;
    v_eligible_workers UUID[];
    v_req RECORD;
    v_required INTEGER := GREATEST(1, COALESCE(p_required_workers, 1));
    v_juris_ok BOOLEAN := TRUE;
    v_coverage_text TEXT := '';
    v_has_skill_config BOOLEAN := FALSE;
    v_skills_text TEXT := '';
    v_skills_ok BOOLEAN := TRUE;
BEGIN
    SELECT id, department_id, jurisdiction_id, category_id, locality, ward, status, verified_by, verified_at
    INTO v_issue
    FROM public.master_issues
    WHERE id = p_master_issue_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Master issue not found', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_wo_cnt
    FROM public.work_orders
    WHERE master_issue_id = p_master_issue_id
      AND status IN ('awaiting_approval', 'work_order_created', 'assigned', 'accepted', 'in_progress', 'work_submitted', 'repair_completed', 'verification_pending', 'awaiting_repair_verification', 'awaiting_government_approval');

    IF v_active_wo_cnt > 0 THEN
        RETURN QUERY SELECT FALSE, 'Active work order exists for this issue; manage completion or cancellation directly', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT ARRAY_AGG(id) INTO v_conflict_ids
    FROM public.field_verification_requests
    WHERE master_issue_id = p_master_issue_id
      AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted');

    IF v_conflict_ids IS NOT NULL AND array_length(v_conflict_ids, 1) > 0 AND NOT COALESCE(p_allow_reassignment, FALSE) THEN
        RETURN QUERY SELECT FALSE, 'Duplicate active assignment prevented for this issue', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT id, role, department_id, account_status, block_reason, blocked_at, availability_status, max_active_assignments,
           assigned_jurisdiction, assigned_jurisdiction_ids, locality, ward, skills, expertise
    INTO v_leader
    FROM public.profiles
    WHERE id = p_team_leader_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Team leader profile not found', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    IF v_leader.role NOT IN ('contractor', 'maintenance_supervisor') THEN
        RETURN QUERY SELECT FALSE, 'Selected user does not hold a Team Leader role (contractor / maintenance_supervisor)', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    IF v_leader.account_status <> 'active' OR v_leader.block_reason IS NOT NULL OR v_leader.blocked_at IS NOT NULL THEN
        RETURN QUERY SELECT FALSE, 'Team leader account is inactive or blocked', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    IF v_leader.availability_status IS NOT NULL AND v_leader.availability_status <> 'available' THEN
        RETURN QUERY SELECT FALSE, 'Team leader is unavailable (' || v_leader.availability_status || ')', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT id, department_id, jurisdiction_id, leader_id, supervisor_id, status, is_suspended, approval_status,
           capacity_jobs, active_jobs_count, service_area, service_areas, base_locality, category, expertise
    INTO v_team
    FROM public.maintenance_teams
    WHERE id = p_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Maintenance team not found', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    IF COALESCE(v_team.is_suspended, FALSE) OR v_team.status <> 'available' OR (v_team.approval_status IS NOT NULL AND v_team.approval_status <> 'approved') THEN
        RETURN QUERY SELECT FALSE, 'Maintenance team is suspended, unapproved, or unavailable', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    IF NOT (
        v_team.leader_id = p_team_leader_id
        OR v_team.supervisor_id = p_team_leader_id
        OR EXISTS (
            SELECT 1 FROM public.team_members tm
            WHERE tm.team_id = p_team_id AND tm.user_id = p_team_leader_id AND tm.role_in_team = 'leader'
        )
    ) THEN
        RETURN QUERY SELECT FALSE, 'Selected Team Leader is not an authorized leader of this team', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT name, slug, default_department_id INTO v_cat
    FROM public.issue_categories
    WHERE id = v_issue.category_id;

    v_target_dept := COALESCE(v_issue.department_id, v_cat.default_department_id);
    v_team_dept := COALESCE(v_team.department_id, v_leader.department_id);

    IF v_target_dept IS NOT NULL THEN
        IF v_team_dept IS NULL OR v_team_dept IS DISTINCT FROM v_target_dept THEN
            RETURN QUERY SELECT FALSE, 'Department mismatch: team belongs to a different department', NULL::UUID, NULL::TEXT, '{}'::uuid[];
            RETURN;
        END IF;
        IF v_leader.department_id IS NOT NULL AND v_leader.department_id IS DISTINCT FROM v_target_dept THEN
            RETURN QUERY SELECT FALSE, 'Department mismatch: team leader belongs to a different department', NULL::UUID, NULL::TEXT, '{}'::uuid[];
            RETURN;
        END IF;
    END IF;

    IF v_issue.jurisdiction_id IS NOT NULL THEN
        SELECT name, code, locality_names INTO v_juris
        FROM public.jurisdictions
        WHERE id = v_issue.jurisdiction_id;
    END IF;

    v_coverage_text := lower(
        concat_ws(
            ' ',
            v_team.service_area,
            array_to_string(COALESCE(v_team.service_areas, '{}'::text[]), ' '),
            v_team.base_locality,
            v_leader.assigned_jurisdiction,
            v_leader.locality,
            v_leader.ward
        )
    );

    IF v_issue.jurisdiction_id IS NOT NULL OR NULLIF(trim(concat_ws('', v_issue.ward, v_issue.locality)), '') IS NOT NULL THEN
        IF v_issue.jurisdiction_id IS NULL
           AND NULLIF(trim(COALESCE(v_issue.ward, '')), '') IS NULL
           AND lower(trim(COALESCE(v_issue.locality, ''))) IN ('mangalore', 'mangaluru', 'mangalore city', 'mangaluru city') THEN
            v_juris_ok := NULLIF(trim(v_coverage_text), '') IS NOT NULL;
        ELSE
            v_juris_ok := (
                (v_issue.jurisdiction_id IS NOT NULL AND (
                    v_team.jurisdiction_id = v_issue.jurisdiction_id
                    OR v_issue.jurisdiction_id = ANY(COALESCE(v_leader.assigned_jurisdiction_ids, '{}'::uuid[]))
                ))
                OR v_coverage_text ~ '(all mangalore|citywide|entire city)'
                OR (NULLIF(trim(COALESCE(v_juris.name, '')), '') IS NOT NULL AND position(lower(regexp_replace(v_juris.name, '\s+(ward|zone|pvs|village)$', '', 'i')) IN v_coverage_text) > 0)
                OR (NULLIF(trim(COALESCE(v_issue.ward, '')), '') IS NOT NULL AND position(lower(regexp_replace(v_issue.ward, '\s+(ward|zone|pvs|village)$', '', 'i')) IN v_coverage_text) > 0)
                OR (NULLIF(trim(COALESCE(v_issue.locality, '')), '') IS NOT NULL AND position(lower(trim(v_issue.locality)) IN v_coverage_text) > 0)
            );
        END IF;
        IF NOT v_juris_ok THEN
            RETURN QUERY SELECT FALSE, 'Jurisdiction mismatch: team/leader does not cover issue location', NULL::UUID, NULL::TEXT, '{}'::uuid[];
            RETURN;
        END IF;
    END IF;

    SELECT string_agg(ts.skill_name, ' ') INTO v_skills_text
    FROM public.team_skills ts
    WHERE ts.team_id = p_team_id;

    v_skills_text := lower(
        concat_ws(
            ' ',
            v_team.expertise,
            v_team.category,
            v_skills_text,
            v_leader.expertise,
            array_to_string(COALESCE(v_leader.skills, '{}'::text[]), ' ')
        )
    );
    v_has_skill_config := NULLIF(trim(v_skills_text), '') IS NOT NULL;

    IF v_has_skill_config AND v_cat.slug IS NOT NULL THEN
        v_skills_ok := EXISTS (
            SELECT 1
            FROM unnest(regexp_split_to_array(lower(coalesce(v_cat.name, '') || ' ' || replace(v_cat.slug, '-', ' ')), '\s+')) kw
            WHERE length(kw) >= 4 AND position(kw IN v_skills_text) > 0
        );
        IF NOT v_skills_ok THEN
            RETURN QUERY SELECT FALSE, 'Skill mismatch: team/leader skills do not match issue category (' || COALESCE(v_cat.name, v_cat.slug) || ')', NULL::UUID, NULL::TEXT, '{}'::uuid[];
            RETURN;
        END IF;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_leader_cnt
    FROM public.field_verification_requests
    WHERE (team_leader_id = p_team_leader_id OR engineer_id = p_team_leader_id)
      AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted')
      AND (NOT COALESCE(p_allow_reassignment, FALSE) OR v_conflict_ids IS NULL OR NOT (id = ANY(v_conflict_ids)));

    IF v_active_leader_cnt >= COALESCE(v_leader.max_active_assignments, 5) THEN
        RETURN QUERY SELECT FALSE, 'Team leader at maximum assignment capacity', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_wo_cnt
    FROM public.work_order_assignments woa
    JOIN public.work_orders wo ON wo.id = woa.work_order_id
    WHERE woa.team_id = p_team_id
      AND wo.status IN ('awaiting_approval', 'work_order_created', 'assigned', 'accepted', 'in_progress', 'work_submitted', 'repair_completed', 'verification_pending', 'awaiting_repair_verification', 'awaiting_government_approval');

    SELECT COUNT(*)::INTEGER INTO v_active_rr_cnt
    FROM public.repair_requests rr
    WHERE rr.team_id = p_team_id
      AND rr.status IN ('pending_team_response', 'accepted', 'quotation_submitted', 'quotation_approved', 'work_order_created')
      AND (NOT COALESCE(p_allow_reassignment, FALSE) OR rr.master_issue_id <> p_master_issue_id);

    IF COALESCE(p_allow_reassignment, FALSE) AND v_conflict_ids IS NOT NULL THEN
        SELECT COUNT(*)::INTEGER INTO v_conflict_same_team_cnt
        FROM public.field_verification_requests
        WHERE id = ANY(v_conflict_ids)
          AND team_id = p_team_id
          AND COALESCE(capacity_reserved, FALSE)
          AND capacity_released_at IS NULL;
    END IF;

    SELECT GREATEST(
        GREATEST(0, COALESCE(v_team.active_jobs_count, 0) - v_conflict_same_team_cnt),
        v_active_wo_cnt + v_active_rr_cnt + (
            SELECT COUNT(*)::INTEGER FROM public.field_verification_requests
            WHERE team_id = p_team_id
              AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted')
              AND (NOT COALESCE(p_allow_reassignment, FALSE) OR v_conflict_ids IS NULL OR NOT (id = ANY(v_conflict_ids)))
        )
    ) INTO v_active_team_cnt;

    IF v_active_team_cnt >= COALESCE(v_team.capacity_jobs, 3) THEN
        RETURN QUERY SELECT FALSE, 'Maintenance team at capacity', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    SELECT ARRAY_AGG(tm.user_id) INTO v_eligible_workers
    FROM (
        SELECT tm.user_id
        FROM public.team_members tm
        JOIN public.profiles wp ON wp.id = tm.user_id
        WHERE tm.team_id = p_team_id
          AND (
              tm.status = 'active'
              OR (
                  COALESCE(p_allow_reassignment, FALSE)
                  AND v_conflict_ids IS NOT NULL
                  AND tm.status = 'committed'
                  AND EXISTS (
                      SELECT 1 FROM public.field_verification_requests fvr_old
                      WHERE fvr_old.id = ANY(v_conflict_ids)
                        AND fvr_old.team_id = p_team_id
                        AND tm.user_id = ANY(fvr_old.assigned_worker_ids)
                  )
              )
          )
          AND wp.account_status = 'active'
          AND wp.block_reason IS NULL
          AND wp.blocked_at IS NULL
          AND (wp.availability_status IS NULL OR wp.availability_status = 'available')
          AND (v_target_dept IS NULL OR COALESCE(tm.department_id, wp.department_id, v_team.department_id) = v_target_dept)
          AND (p_assigned_worker_ids IS NULL OR array_length(p_assigned_worker_ids, 1) IS NULL OR tm.user_id = ANY(p_assigned_worker_ids))
        ORDER BY tm.joined_at ASC
        LIMIT v_required
        FOR UPDATE OF tm
    ) tm;

    IF v_eligible_workers IS NULL OR array_length(v_eligible_workers, 1) < v_required THEN
        RETURN QUERY SELECT
            FALSE,
            'Insufficient workers: requires ' || v_required || ', found ' || COALESCE(array_length(v_eligible_workers, 1), 0),
            NULL::UUID,
            NULL::TEXT,
            '{}'::uuid[];
        RETURN;
    END IF;

    IF COALESCE(p_allow_reassignment, FALSE) AND v_conflict_ids IS NOT NULL AND array_length(v_conflict_ids, 1) > 0 THEN
        FOREACH v_cid IN ARRAY v_conflict_ids LOOP
            PERFORM public.release_staff_assignment_capacity_atomic(v_cid);
        END LOOP;
        UPDATE public.field_verification_requests
        SET status = 'cancelled',
            government_decision_reason = COALESCE(NULLIF(trim(p_reassignment_reason), ''), 'Superseded by staff reassignment')
        WHERE id = ANY(v_conflict_ids);
    END IF;

    INSERT INTO public.field_verification_requests (
        master_issue_id,
        requested_by,
        engineer_id,
        assignment_kind,
        team_id,
        team_leader_id,
        required_workers,
        assigned_worker_ids,
        reason,
        instructions,
        deadline,
        status,
        recommendation_snapshot,
        capacity_reserved,
        capacity_released_at
    ) VALUES (
        p_master_issue_id,
        p_requested_by,
        NULL,
        'verification',
        p_team_id,
        p_team_leader_id,
        v_required,
        v_eligible_workers,
        p_reason,
        p_instructions,
        p_deadline,
        'assigned',
        COALESCE(p_recommendation_snapshot, '{}'::jsonb),
        TRUE,
        NULL
    )
    RETURNING id, field_verification_requests.request_code INTO v_req;

    UPDATE public.team_members
    SET status = 'committed'
    WHERE team_id = p_team_id AND user_id = ANY(v_eligible_workers);

    UPDATE public.profiles
    SET active_assignments_count = COALESCE(active_assignments_count, 0) + 1
    WHERE id = p_team_leader_id;

    UPDATE public.maintenance_teams
    SET active_jobs_count = COALESCE(active_jobs_count, 0) + 1
    WHERE id = p_team_id;

    UPDATE public.master_issues
    SET status = 'inspection_assigned',
        verified_by = COALESCE(verified_by, p_requested_by),
        verified_at = COALESCE(verified_at, NOW())
    WHERE id = p_master_issue_id;

    RETURN QUERY SELECT TRUE, 'OK', v_req.id, v_req.request_code, v_eligible_workers;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.assign_team_leader_verification_atomic(
    UUID, UUID, UUID, UUID, INTEGER, UUID[], TEXT, TEXT, DATE, BOOLEAN, TEXT, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_team_leader_verification_atomic(
    UUID, UUID, UUID, UUID, INTEGER, UUID[], TEXT, TEXT, DATE, BOOLEAN, TEXT, JSONB
) TO service_role;

CREATE OR REPLACE FUNCTION public.assign_field_engineer_info_atomic(
    p_master_issue_id UUID,
    p_requested_by UUID,
    p_engineer_id UUID,
    p_requested_info_details TEXT,
    p_instructions TEXT DEFAULT NULL,
    p_deadline DATE DEFAULT NULL,
    p_allow_reassignment BOOLEAN DEFAULT FALSE,
    p_reassignment_reason TEXT DEFAULT NULL,
    p_recommendation_snapshot JSONB DEFAULT '{}'::jsonb
)
RETURNS TABLE (
    allowed BOOLEAN,
    reason TEXT,
    request_id UUID,
    request_code TEXT
) AS $$
DECLARE
    v_issue RECORD;
    v_cat RECORD;
    v_juris RECORD;
    v_eng RECORD;
    v_target_dept UUID;
    v_active_wo_cnt INTEGER := 0;
    v_active_cnt INTEGER := 0;
    v_conflict_ids UUID[];
    v_cid UUID;
    v_req RECORD;
    v_juris_ok BOOLEAN := TRUE;
    v_coverage_text TEXT := '';
    v_has_skill_config BOOLEAN := FALSE;
    v_skills_text TEXT := '';
    v_skills_ok BOOLEAN := TRUE;
BEGIN
    SELECT id, department_id, jurisdiction_id, category_id, locality, ward, status
    INTO v_issue
    FROM public.master_issues
    WHERE id = p_master_issue_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'Master issue not found', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_wo_cnt
    FROM public.work_orders
    WHERE master_issue_id = p_master_issue_id
      AND status IN ('awaiting_approval', 'work_order_created', 'assigned', 'accepted', 'in_progress', 'work_submitted', 'repair_completed', 'verification_pending', 'awaiting_repair_verification', 'awaiting_government_approval');

    IF v_active_wo_cnt > 0 THEN
        RETURN QUERY SELECT FALSE, 'Active work order exists for this issue; manage completion or cancellation directly', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    SELECT ARRAY_AGG(id) INTO v_conflict_ids
    FROM public.field_verification_requests
    WHERE master_issue_id = p_master_issue_id
      AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted');

    IF v_conflict_ids IS NOT NULL AND array_length(v_conflict_ids, 1) > 0 AND NOT COALESCE(p_allow_reassignment, FALSE) THEN
        RETURN QUERY SELECT FALSE, 'Duplicate active assignment prevented for this issue', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    SELECT id, role, department_id, account_status, block_reason, blocked_at, availability_status, max_active_assignments,
           assigned_jurisdiction, assigned_jurisdiction_ids, locality, ward, skills, expertise
    INTO v_eng
    FROM public.profiles
    WHERE id = p_engineer_id
    FOR UPDATE;

    IF NOT FOUND OR v_eng.role NOT IN ('engineer', 'field_inspector') THEN
        RETURN QUERY SELECT FALSE, 'Selected user is not an active Field Engineer', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    IF v_eng.account_status <> 'active' OR v_eng.block_reason IS NOT NULL OR v_eng.blocked_at IS NOT NULL THEN
        RETURN QUERY SELECT FALSE, 'Field Engineer account is inactive or blocked', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    IF v_eng.availability_status IS NOT NULL AND v_eng.availability_status <> 'available' THEN
        RETURN QUERY SELECT FALSE, 'Field Engineer is unavailable (' || v_eng.availability_status || ')', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    SELECT name, slug, default_department_id INTO v_cat
    FROM public.issue_categories
    WHERE id = v_issue.category_id;

    v_target_dept := COALESCE(v_issue.department_id, v_cat.default_department_id);
    IF v_target_dept IS NOT NULL AND (v_eng.department_id IS NULL OR v_eng.department_id IS DISTINCT FROM v_target_dept) THEN
        RETURN QUERY SELECT FALSE, 'Department mismatch: engineer does not belong to report department', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    IF v_issue.jurisdiction_id IS NOT NULL THEN
        SELECT name, code, locality_names INTO v_juris
        FROM public.jurisdictions
        WHERE id = v_issue.jurisdiction_id;
    END IF;

    v_coverage_text := lower(
        concat_ws(' ', v_eng.assigned_jurisdiction, v_eng.locality, v_eng.ward)
    );
    IF v_issue.jurisdiction_id IS NOT NULL OR NULLIF(trim(concat_ws('', v_issue.ward, v_issue.locality)), '') IS NOT NULL THEN
        IF v_issue.jurisdiction_id IS NULL
           AND NULLIF(trim(COALESCE(v_issue.ward, '')), '') IS NULL
           AND lower(trim(COALESCE(v_issue.locality, ''))) IN ('mangalore', 'mangaluru', 'mangalore city', 'mangaluru city') THEN
            v_juris_ok := NULLIF(trim(v_coverage_text), '') IS NOT NULL;
        ELSE
            v_juris_ok := (
                (v_issue.jurisdiction_id IS NOT NULL AND v_issue.jurisdiction_id = ANY(COALESCE(v_eng.assigned_jurisdiction_ids, '{}'::uuid[])))
                OR v_coverage_text ~ '(all mangalore|citywide|entire city)'
                OR (NULLIF(trim(COALESCE(v_juris.name, '')), '') IS NOT NULL AND position(lower(regexp_replace(v_juris.name, '\s+(ward|zone|pvs|village)$', '', 'i')) IN v_coverage_text) > 0)
                OR (NULLIF(trim(COALESCE(v_issue.ward, '')), '') IS NOT NULL AND position(lower(regexp_replace(v_issue.ward, '\s+(ward|zone|pvs|village)$', '', 'i')) IN v_coverage_text) > 0)
                OR (NULLIF(trim(COALESCE(v_issue.locality, '')), '') IS NOT NULL AND position(lower(trim(v_issue.locality)) IN v_coverage_text) > 0)
            );
        END IF;
        IF NOT v_juris_ok THEN
            RETURN QUERY SELECT FALSE, 'Jurisdiction mismatch: engineer does not cover issue location', NULL::UUID, NULL::TEXT;
            RETURN;
        END IF;
    END IF;

    v_skills_text := lower(concat_ws(' ', v_eng.expertise, array_to_string(COALESCE(v_eng.skills, '{}'::text[]), ' ')));
    v_has_skill_config := NULLIF(trim(v_skills_text), '') IS NOT NULL;
    IF v_has_skill_config AND v_cat.slug IS NOT NULL THEN
        v_skills_ok := EXISTS (
            SELECT 1
            FROM unnest(regexp_split_to_array(lower(coalesce(v_cat.name, '') || ' ' || replace(v_cat.slug, '-', ' ')), '\s+')) kw
            WHERE length(kw) >= 4 AND position(kw IN v_skills_text) > 0
        );
        IF NOT v_skills_ok THEN
            RETURN QUERY SELECT FALSE, 'Skill mismatch: engineer expertise does not match issue category (' || COALESCE(v_cat.name, v_cat.slug) || ')', NULL::UUID, NULL::TEXT;
            RETURN;
        END IF;
    END IF;

    SELECT COUNT(*)::INTEGER INTO v_active_cnt
    FROM public.field_verification_requests
    WHERE (engineer_id = p_engineer_id OR team_leader_id = p_engineer_id)
      AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted')
      AND (NOT COALESCE(p_allow_reassignment, FALSE) OR v_conflict_ids IS NULL OR NOT (id = ANY(v_conflict_ids)));

    IF v_active_cnt >= COALESCE(v_eng.max_active_assignments, 4) THEN
        RETURN QUERY SELECT FALSE, 'Field Engineer at maximum assignment capacity', NULL::UUID, NULL::TEXT;
        RETURN;
    END IF;

    IF COALESCE(p_allow_reassignment, FALSE) AND v_conflict_ids IS NOT NULL AND array_length(v_conflict_ids, 1) > 0 THEN
        FOREACH v_cid IN ARRAY v_conflict_ids LOOP
            PERFORM public.release_staff_assignment_capacity_atomic(v_cid);
        END LOOP;
        UPDATE public.field_verification_requests
        SET status = 'cancelled',
            government_decision_reason = COALESCE(NULLIF(trim(p_reassignment_reason), ''), 'Superseded by engineer reassignment')
        WHERE id = ANY(v_conflict_ids);
    END IF;

    INSERT INTO public.field_verification_requests (
        master_issue_id,
        requested_by,
        engineer_id,
        assignment_kind,
        requested_info_details,
        reason,
        instructions,
        deadline,
        status,
        recommendation_snapshot,
        capacity_reserved,
        capacity_released_at
    ) VALUES (
        p_master_issue_id,
        p_requested_by,
        p_engineer_id,
        'additional_info',
        p_requested_info_details,
        p_requested_info_details,
        COALESCE(p_instructions, p_requested_info_details),
        p_deadline,
        'assigned',
        COALESCE(p_recommendation_snapshot, '{}'::jsonb),
        TRUE,
        NULL
    )
    RETURNING id, field_verification_requests.request_code INTO v_req;

    UPDATE public.profiles
    SET active_assignments_count = COALESCE(active_assignments_count, 0) + 1
    WHERE id = p_engineer_id;

    UPDATE public.master_issues
    SET status = 'awaiting_verification',
        verification_notes = 'Additional information requested via Field Engineer: ' || left(p_requested_info_details, 400)
    WHERE id = p_master_issue_id;

    RETURN QUERY SELECT TRUE, 'OK', v_req.id, v_req.request_code;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.assign_field_engineer_info_atomic(
    UUID, UUID, UUID, TEXT, TEXT, DATE, BOOLEAN, TEXT, JSONB
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_field_engineer_info_atomic(
    UUID, UUID, UUID, TEXT, TEXT, DATE, BOOLEAN, TEXT, JSONB
) TO service_role;

CREATE OR REPLACE FUNCTION public.find_followed_locations_within_radius(
    p_latitude DOUBLE PRECISION,
    p_longitude DOUBLE PRECISION,
    p_event_kind TEXT DEFAULT 'new_issue',
    p_exclude_user_id UUID DEFAULT NULL
)
RETURNS TABLE (
    id UUID,
    user_id UUID,
    label TEXT,
    locality TEXT,
    ward TEXT,
    address TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    radius_meters INTEGER,
    notify_new_issues BOOLEAN,
    notify_repairs BOOLEAN,
    distance_meters DOUBLE PRECISION,
    notification_prefs JSONB
) AS $$
DECLARE
    v_point GEOGRAPHY;
BEGIN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN
        RETURN;
    END IF;

    v_point := ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography;

    RETURN QUERY
    SELECT
        fl.id,
        fl.user_id,
        fl.label,
        fl.locality,
        fl.ward,
        fl.address,
        fl.latitude,
        fl.longitude,
        LEAST(GREATEST(COALESCE(fl.radius_meters, 1000), 1), 1000)::INTEGER AS radius_meters,
        COALESCE(fl.notify_new_issues, TRUE) AS notify_new_issues,
        COALESCE(fl.notify_repairs, TRUE) AS notify_repairs,
        ST_Distance(
            COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
            v_point
        ) AS distance_meters,
        p.notification_prefs
    FROM public.followed_locations fl
    JOIN public.profiles p ON p.id = fl.user_id
    WHERE p.account_status = 'active'
      AND (p_exclude_user_id IS NULL OR fl.user_id <> p_exclude_user_id)
      AND (
          (p_event_kind = 'new_issue' AND COALESCE(fl.notify_new_issues, TRUE) = TRUE)
          OR (p_event_kind = 'repair_update' AND COALESCE(fl.notify_repairs, TRUE) = TRUE)
      )
      AND ST_DWithin(
          COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
          v_point,
          LEAST(GREATEST(COALESCE(fl.radius_meters, 1000), 1), 1000)
      )
    ORDER BY fl.user_id, distance_meters ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.find_followed_locations_within_radius(DOUBLE PRECISION, DOUBLE PRECISION, TEXT, UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_followed_locations_within_radius(DOUBLE PRECISION, DOUBLE PRECISION, TEXT, UUID)
    TO service_role;

-- ----------------------------------------------------------------------------
-- 8. Role Grants & PostgREST Schema Cache Refresh
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.repair_req_seq, public.inspection_req_seq, public.repair_app_seq, public.expenditure_seq
    TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.field_verification_requests, public.inspections, public.repair_requests, public.budgets, public.maintenance_expenditures
    TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.device_tokens, public.followed_locations
    TO authenticated;
GRANT SELECT ON TABLE public.team_members, public.repair_team_applications, public.fcm_delivery_logs, public.reward_configurations
    TO authenticated;

NOTIFY pgrst, 'reload schema';
