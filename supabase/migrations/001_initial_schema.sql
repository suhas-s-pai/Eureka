-- ============================================================================
-- Kudla360: Smart Public Infrastructure Intelligence & Maintenance Platform
-- Migration 001: Initial Relational Schema with PostGIS
-- ============================================================================

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";

-- ============================================================================
-- 1. PROFILES (Linked to Supabase auth.users)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    phone TEXT,
    role TEXT NOT NULL DEFAULT 'citizen' CHECK (
        role IN (
            'citizen',
            'traffic_police',
            'government_admin',
            'department_officer',
            'field_inspector',
            'engineer',
            'maintenance_supervisor',
            'contractor',
            'auditor'
        )
    ),
    department_id UUID,
    locality TEXT,
    ward TEXT,
    account_status TEXT NOT NULL DEFAULT 'active' CHECK (
        account_status IN ('active', 'pending_approval', 'suspended', 'deactivated', 'deletion_requested')
    ),
    contribution_points INTEGER NOT NULL DEFAULT 0,
    badges JSONB NOT NULL DEFAULT '[]'::jsonb,
    notification_prefs JSONB NOT NULL DEFAULT '{"new_issues": true, "verification": true, "repair_scheduled": true, "repair_completed": true}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. DEPARTMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL UNIQUE,
    code TEXT NOT NULL UNIQUE,
    description TEXT,
    head_officer_name TEXT,
    contact_email TEXT,
    contact_phone TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles
    ADD CONSTRAINT fk_profiles_department
    FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE SET NULL;

-- ============================================================================
-- 3. JURISDICTIONS (Wards, PVS, Villages, Zones in Dakshina Kannada / Mangalore)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.jurisdictions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    jurisdiction_type TEXT NOT NULL CHECK (jurisdiction_type IN ('ward', 'pvs', 'village', 'zone', 'highway_corridor')),
    authority_name TEXT NOT NULL DEFAULT 'Mangalore City Corporation',
    locality_names TEXT[] DEFAULT '{}',
    center_lat DOUBLE PRECISION NOT NULL,
    center_lng DOUBLE PRECISION NOT NULL,
    center_geog GEOGRAPHY(Point, 4326),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. ISSUE CATEGORIES (13 Required Categories)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.issue_categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    default_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    emergency_capable BOOLEAN NOT NULL DEFAULT FALSE,
    icon_name TEXT NOT NULL DEFAULT 'AlertTriangle',
    display_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- ============================================================================
-- 5. INFRASTRUCTURE ASSETS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.infrastructure_assets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    asset_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE SET NULL,
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    location_geog GEOGRAPHY(Point, 4326),
    condition_status TEXT NOT NULL DEFAULT 'operational' CHECK (
        condition_status IN ('operational', 'degraded', 'critical', 'under_repair')
    ),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 6. MASTER ISSUES (Consolidated Infrastructure Problems)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.master_issue_seq START 1001;

CREATE TABLE IF NOT EXISTS public.master_issues (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    issue_code TEXT NOT NULL UNIQUE DEFAULT ('KD-' || nextval('public.master_issue_seq')::TEXT),
    title TEXT NOT NULL,
    description TEXT,
    category_id UUID NOT NULL REFERENCES public.issue_categories(id),
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    asset_id UUID REFERENCES public.infrastructure_assets(id) ON DELETE SET NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    location_geog GEOGRAPHY(Point, 4326),
    address TEXT,
    locality TEXT,
    ward TEXT,
    status TEXT NOT NULL DEFAULT 'report_submitted' CHECK (
        status IN (
            'report_submitted',
            'under_analysis',
            'awaiting_verification',
            'verified',
            'prioritised',
            'awaiting_approval',
            'work_order_created',
            'assigned',
            'in_progress',
            'repair_completed',
            'awaiting_repair_verification',
            'resolved',
            'reopened',
            'rejected_with_reason'
        )
    ),
    verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (
        verification_status IN ('unverified', 'community_supported', 'urgent_verification_needed', 'field_verified', 'disputed', 'rejected')
    ),
    risk_score NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (risk_score >= 0 AND risk_score <= 100),
    evidence_confidence NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (evidence_confidence >= 0 AND evidence_confidence <= 100),
    priority_level TEXT NOT NULL DEFAULT 'medium' CHECK (
        priority_level IN ('emergency', 'critical', 'high', 'medium', 'low')
    ),
    recommended_action TEXT NOT NULL DEFAULT 'urgent_verification' CHECK (
        recommended_action IN (
            'immediate_safety_escalation',
            'urgent_verification',
            'priority_repair',
            'scheduled_maintenance',
            'routine_monitoring',
            'request_additional_evidence'
        )
    ),
    is_emergency BOOLEAN NOT NULL DEFAULT FALSE,
    emergency_reason TEXT,
    report_count INTEGER NOT NULL DEFAULT 1,
    is_demo_data BOOLEAN NOT NULL DEFAULT FALSE,
    first_reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    reopened_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 7. REPORTS (Individual Citizen & Traffic Police Submissions)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.report_seq START 5001;

CREATE TABLE IF NOT EXISTS public.reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    report_code TEXT NOT NULL UNIQUE DEFAULT ('RPT-' || nextval('public.report_seq')::TEXT),
    reporter_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    reporter_role TEXT NOT NULL DEFAULT 'citizen',
    category_id UUID NOT NULL REFERENCES public.issue_categories(id),
    description TEXT NOT NULL,
    severity_observation TEXT CHECK (severity_observation IN ('low', 'moderate', 'high', 'critical')),
    traffic_exposure_note TEXT,
    is_accident_prone BOOLEAN NOT NULL DEFAULT FALSE,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    location_geog GEOGRAPHY(Point, 4326),
    address TEXT,
    locality TEXT,
    ward TEXT,
    verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (
        verification_status IN ('pending', 'verified', 'needs_info', 'flagged', 'rejected')
    ),
    status TEXT NOT NULL DEFAULT 'report_submitted',
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    is_duplicate_candidate BOOLEAN NOT NULL DEFAULT FALSE,
    duplicate_similarity_score NUMERIC(5,2),
    is_demo_data BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 8. REPORT MEDIA
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.report_media (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    report_id UUID REFERENCES public.reports(id) ON DELETE CASCADE,
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL,
    public_url TEXT NOT NULL,
    file_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    media_type TEXT NOT NULL DEFAULT 'evidence' CHECK (
        media_type IN ('evidence', 'community_validation', 'inspection', 'before_repair', 'after_repair')
    ),
    uploaded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 9. ISSUE REPORTS (Report-to-Master-Issue Relationships)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.issue_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    report_id UUID NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    link_type TEXT NOT NULL DEFAULT 'primary' CHECK (link_type IN ('primary', 'duplicate', 'supporting', 'traffic_police_evidence')),
    similarity_score NUMERIC(5,2) DEFAULT 100.00,
    distance_meters NUMERIC(8,2) DEFAULT 0,
    review_status TEXT NOT NULL DEFAULT 'auto_linked' CHECK (review_status IN ('auto_linked', 'pending_review', 'confirmed', 'separated')),
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (master_issue_id, report_id)
);

-- ============================================================================
-- 10. EVIDENCE ANALYSIS (AI-Assisted Adapter Results)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.evidence_analysis (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    report_id UUID REFERENCES public.reports(id) ON DELETE CASCADE,
    master_issue_id UUID REFERENCES public.master_issues(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'demo-heuristic-adapter',
    model_name TEXT NOT NULL DEFAULT 'kudla360-demo-v1',
    is_demo_mode BOOLEAN NOT NULL DEFAULT TRUE,
    outcome TEXT NOT NULL CHECK (
        outcome IN ('consistent', 'possible_duplicate', 'insufficient_evidence', 'potentially_suspicious', 'requires_inspection')
    ),
    category_consistency_score NUMERIC(5,2) DEFAULT 0,
    visible_damage_level TEXT CHECK (visible_damage_level IN ('low', 'moderate', 'high', 'severe', 'unclear')),
    image_quality_score NUMERIC(5,2) DEFAULT 0,
    summary TEXT NOT NULL,
    disclaimer TEXT NOT NULL DEFAULT 'AI-assisted preliminary estimate only. Does not guarantee image authenticity or exact physical measurements. Requires authorized inspection where needed.',
    raw_response JSONB NOT NULL DEFAULT '{}'::jsonb,
    analyzed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 11. COMMUNITY VALIDATIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.community_validations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    vote_type TEXT NOT NULL CHECK (vote_type IN ('confirm', 'flag')),
    reason TEXT,
    supporting_media_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (master_issue_id, user_id)
);

-- ============================================================================
-- 12. INSPECTIONS (Field Inspectors & Engineers)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.inspections (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    inspector_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    inspector_role TEXT NOT NULL,
    inspection_type TEXT NOT NULL DEFAULT 'field' CHECK (inspection_type IN ('field', 'engineering')),
    physical_observations TEXT NOT NULL,
    technical_notes TEXT,
    recommended_method TEXT,
    estimated_repair_cost NUMERIC(12,2),
    estimated_duration_hours INTEGER,
    verification_result TEXT NOT NULL CHECK (
        verification_result IN ('verified', 'needs_more_evidence', 'rejected', 'emergency_escalated')
    ),
    media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    inspected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 13. SCORING CONFIGURATIONS & 14. SCORING CRITERIA
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.scoring_configurations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    version TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    effective_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.scoring_criteria (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    config_id UUID NOT NULL REFERENCES public.scoring_configurations(id) ON DELETE CASCADE,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE CASCADE,
    criterion_key TEXT NOT NULL,
    criterion_label TEXT NOT NULL,
    weight NUMERIC(5,4) NOT NULL CHECK (weight >= 0 AND weight <= 1),
    max_score NUMERIC(5,2) NOT NULL DEFAULT 100,
    description TEXT
);

-- ============================================================================
-- 15. RISK ASSESSMENTS (Explainable Priority History & Overrides)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.risk_assessments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    config_id UUID REFERENCES public.scoring_configurations(id) ON DELETE SET NULL,
    scoring_version TEXT NOT NULL,
    risk_score NUMERIC(5,2) NOT NULL,
    evidence_confidence NUMERIC(5,2) NOT NULL,
    priority_level TEXT NOT NULL,
    recommended_action TEXT NOT NULL,
    is_emergency BOOLEAN NOT NULL DEFAULT FALSE,
    calculation_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
    explanation_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_override BOOLEAN NOT NULL DEFAULT FALSE,
    override_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    override_reason TEXT,
    previous_score NUMERIC(5,2),
    previous_recommendation TEXT,
    assessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 16. MAINTENANCE TEAMS, 17. TEAM SKILLS, 18. EQUIPMENT
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.maintenance_teams (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL UNIQUE,
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    supervisor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'deployed', 'on_leave')),
    capacity_jobs INTEGER NOT NULL DEFAULT 3,
    active_jobs_count INTEGER NOT NULL DEFAULT 0,
    base_locality TEXT,
    contact_phone TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.team_skills (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    team_id UUID NOT NULL REFERENCES public.maintenance_teams(id) ON DELETE CASCADE,
    skill_name TEXT NOT NULL,
    category_id UUID REFERENCES public.issue_categories(id) ON DELETE SET NULL,
    certification_level TEXT DEFAULT 'standard'
);

CREATE TABLE IF NOT EXISTS public.equipment (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name TEXT NOT NULL,
    code TEXT NOT NULL UNIQUE,
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    assigned_team_id UUID REFERENCES public.maintenance_teams(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'in_use', 'maintenance')),
    quantity INTEGER NOT NULL DEFAULT 1,
    location TEXT
);

-- ============================================================================
-- 19. BUDGETS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.budgets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
    jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    fiscal_year TEXT NOT NULL DEFAULT '2026-27',
    allocated_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    approved_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    spent_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    remaining_amount NUMERIC(14,2) GENERATED ALWAYS AS (allocated_amount - spent_amount) STORED,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (department_id, fiscal_year)
);

-- ============================================================================
-- 20. WORK ORDERS, 21. ASSIGNMENTS, 22. WORK PROGRESS, 23. REPAIR VERIFICATIONS
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.work_order_seq START 2001;

CREATE TABLE IF NOT EXISTS public.work_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    work_order_code TEXT NOT NULL UNIQUE DEFAULT ('WO-' || nextval('public.work_order_seq')::TEXT),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    budget_id UUID REFERENCES public.budgets(id) ON DELETE SET NULL,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    contractor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    work_description TEXT NOT NULL,
    estimated_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
    approved_budget NUMERIC(12,2) NOT NULL DEFAULT 0,
    actual_cost NUMERIC(12,2) DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'work_order_created' CHECK (
        status IN (
            'awaiting_approval',
            'work_order_created',
            'assigned',
            'in_progress',
            'repair_completed',
            'awaiting_repair_verification',
            'resolved',
            'reopened',
            'cancelled'
        )
    ),
    start_date DATE,
    target_completion_date DATE,
    actual_completion_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.work_order_assignments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    work_order_id UUID NOT NULL REFERENCES public.work_orders(id) ON DELETE CASCADE,
    team_id UUID REFERENCES public.maintenance_teams(id) ON DELETE SET NULL,
    contractor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    notes TEXT,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.work_progress (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    work_order_id UUID NOT NULL REFERENCES public.work_orders(id) ON DELETE CASCADE,
    updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
    status_note TEXT NOT NULL,
    materials_used JSONB NOT NULL DEFAULT '[]'::jsonb,
    actual_cost_incurred NUMERIC(12,2) DEFAULT 0,
    before_media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    after_media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.repair_verifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    work_order_id UUID NOT NULL REFERENCES public.work_orders(id) ON DELETE CASCADE,
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    verified_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    verification_status TEXT NOT NULL CHECK (verification_status IN ('approved_resolved', 'rejected_reopen')),
    observations TEXT NOT NULL,
    media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 24. NOTIFICATIONS, 25. FOLLOWED LOCATIONS, 26. REWARD TRANSACTIONS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.notifications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'verification', 'repair', 'emergency', 'reward')),
    related_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    related_report_id UUID REFERENCES public.reports(id) ON DELETE SET NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.followed_locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    locality TEXT NOT NULL,
    ward TEXT,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    radius_meters INTEGER NOT NULL DEFAULT 1000,
    notify_new_issues BOOLEAN NOT NULL DEFAULT TRUE,
    notify_repairs BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reward_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    points INTEGER NOT NULL,
    reason TEXT NOT NULL,
    related_report_id UUID REFERENCES public.reports(id) ON DELETE SET NULL,
    transaction_type TEXT NOT NULL DEFAULT 'earned' CHECK (transaction_type IN ('earned', 'revoked', 'badge')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 27. AUDIT LOGS (Immutable Transparency Trail)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    user_email TEXT,
    user_role TEXT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id UUID,
    related_issue_id UUID REFERENCES public.master_issues(id) ON DELETE SET NULL,
    previous_value JSONB,
    new_value JSONB,
    reason TEXT,
    approval_info JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- INDEXES & GEOSPATIAL INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_master_issues_geog ON public.master_issues USING GIST (location_geog);
CREATE INDEX IF NOT EXISTS idx_master_issues_risk ON public.master_issues (risk_score DESC);
CREATE INDEX IF NOT EXISTS idx_master_issues_status ON public.master_issues (status);
CREATE INDEX IF NOT EXISTS idx_master_issues_category ON public.master_issues (category_id);
CREATE INDEX IF NOT EXISTS idx_master_issues_department ON public.master_issues (department_id);

CREATE INDEX IF NOT EXISTS idx_reports_geog ON public.reports USING GIST (location_geog);
CREATE INDEX IF NOT EXISTS idx_reports_reporter ON public.reports (reporter_id);
CREATE INDEX IF NOT EXISTS idx_reports_master_issue ON public.reports (master_issue_id);

CREATE INDEX IF NOT EXISTS idx_work_orders_issue ON public.work_orders (master_issue_id);
CREATE INDEX IF NOT EXISTS idx_work_orders_status ON public.work_orders (status);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications (user_id, is_read);

-- ============================================================================
-- TRIGGERS: Auto-populate PostGIS geography & updated_at timestamps
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sync_geog_point()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
        NEW.location_geog := ST_SetSRID(ST_MakePoint(NEW.longitude, NEW.latitude), 4326)::geography;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_master_issues_geog
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.master_issues
    FOR EACH ROW EXECUTE FUNCTION public.sync_geog_point();

CREATE TRIGGER trg_reports_geog
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.reports
    FOR EACH ROW EXECUTE FUNCTION public.sync_geog_point();

CREATE TRIGGER trg_assets_geog
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.infrastructure_assets
    FOR EACH ROW EXECUTE FUNCTION public.sync_geog_point();

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_master_issues_updated_at BEFORE UPDATE ON public.master_issues FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_reports_updated_at BEFORE UPDATE ON public.reports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_work_orders_updated_at BEFORE UPDATE ON public.work_orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- TRIGGER: Auto-create Citizen profile on Supabase Auth signup
-- Security: Always forces role = 'citizen' on self-signup!
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, email, phone, role, locality, account_status)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)),
        NEW.email,
        NEW.raw_user_meta_data->>'phone',
        'citizen',
        COALESCE(NEW.raw_user_meta_data->>'locality', 'Mangalore'),
        'active'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
