-- ============================================================================
-- Kudla360: Migration 002 - Row Level Security (RLS), PostGIS RPC & Storage
-- ============================================================================

-- Helper function to check user role from profiles
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT AS $$
    SELECT role FROM public.profiles WHERE id = auth.uid();
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_official()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.profiles
        WHERE id = auth.uid()
        AND role IN (
            'government_admin', 'department_officer', 'field_inspector',
            'engineer', 'maintenance_supervisor', 'contractor', 'auditor', 'traffic_police'
        )
        AND account_status = 'active'
    );
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- PostGIS RPC: Find nearby master issues within radius_meters
CREATE OR REPLACE FUNCTION public.find_nearby_master_issues(
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    radius_meters DOUBLE PRECISION DEFAULT 1500,
    filter_category_id UUID DEFAULT NULL
)
RETURNS TABLE (
    id UUID,
    issue_code TEXT,
    title TEXT,
    category_id UUID,
    status TEXT,
    verification_status TEXT,
    risk_score NUMERIC,
    evidence_confidence NUMERIC,
    priority_level TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    address TEXT,
    locality TEXT,
    report_count INTEGER,
    is_emergency BOOLEAN,
    distance_meters DOUBLE PRECISION
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        mi.id,
        mi.issue_code,
        mi.title,
        mi.category_id,
        mi.status,
        mi.verification_status,
        mi.risk_score,
        mi.evidence_confidence,
        mi.priority_level,
        mi.latitude,
        mi.longitude,
        mi.address,
        mi.locality,
        mi.report_count,
        mi.is_emergency,
        ST_Distance(
            mi.location_geog,
            ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
        ) AS distance_meters
    FROM public.master_issues mi
    WHERE ST_DWithin(
        mi.location_geog,
        ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography,
        radius_meters
    )
    AND (filter_category_id IS NULL OR mi.category_id = filter_category_id)
    ORDER BY distance_meters ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ============================================================================
-- ENABLE RLS ON ALL TABLES
-- ============================================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jurisdictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.infrastructure_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.master_issues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.issue_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_analysis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_validations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inspections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scoring_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scoring_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_order_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.followed_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- RLS POLICIES
-- ============================================================================

-- PROFILES: Users view/edit own profile (cannot self-escalate role); Admins view/manage all
CREATE POLICY "Users can view own profile" ON public.profiles
    FOR SELECT USING (auth.uid() = id OR public.get_my_role() = 'government_admin');

CREATE POLICY "Users can update own non-role fields" ON public.profiles
    FOR UPDATE USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id AND role = (SELECT role FROM public.profiles WHERE id = auth.uid()));

CREATE POLICY "Admins manage all profiles" ON public.profiles
    FOR ALL USING (public.get_my_role() = 'government_admin');

-- REFERENCE TABLES: Public read, admin write
CREATE POLICY "Public read departments" ON public.departments FOR SELECT USING (TRUE);
CREATE POLICY "Public read jurisdictions" ON public.jurisdictions FOR SELECT USING (TRUE);
CREATE POLICY "Public read issue_categories" ON public.issue_categories FOR SELECT USING (TRUE);
CREATE POLICY "Public read assets" ON public.infrastructure_assets FOR SELECT USING (TRUE);

-- MASTER ISSUES: Public read (no reporter PII stored here), officials manage
CREATE POLICY "Public read master_issues" ON public.master_issues FOR SELECT USING (TRUE);
CREATE POLICY "Officials manage master_issues" ON public.master_issues
    FOR ALL USING (public.is_official());

-- REPORTS: Reporters see own reports; officials see all
CREATE POLICY "Reporters view own reports" ON public.reports
    FOR SELECT USING (auth.uid() = reporter_id OR public.is_official());

CREATE POLICY "Authenticated users insert own reports" ON public.reports
    FOR INSERT WITH CHECK (auth.uid() = reporter_id);

-- REPORT MEDIA: Public read for master_issue evidence, reporters insert own
CREATE POLICY "Read report media" ON public.report_media
    FOR SELECT USING (TRUE);
CREATE POLICY "Upload own media" ON public.report_media
    FOR INSERT WITH CHECK (auth.uid() = uploaded_by);

-- COMMUNITY VALIDATIONS: Authenticated read/insert own
CREATE POLICY "Read community validations" ON public.community_validations FOR SELECT USING (TRUE);
CREATE POLICY "Insert own validation" ON public.community_validations
    FOR INSERT WITH CHECK (auth.uid() = user_id);

-- NOTIFICATIONS & FOLLOWED LOCATIONS & REWARDS: Private to user
CREATE POLICY "Own notifications" ON public.notifications
    FOR ALL USING (auth.uid() = user_id);

CREATE POLICY "Own followed locations" ON public.followed_locations
    FOR ALL USING (auth.uid() = user_id);

CREATE POLICY "Own reward transactions" ON public.reward_transactions
    FOR SELECT USING (auth.uid() = user_id);

-- INTELLIGENCE & WORK ORDERS & INSPECTIONS: Officials read/write per role
CREATE POLICY "Public read risk_assessments" ON public.risk_assessments FOR SELECT USING (TRUE);
CREATE POLICY "Public read scoring_configurations" ON public.scoring_configurations FOR SELECT USING (TRUE);
CREATE POLICY "Public read scoring_criteria" ON public.scoring_criteria FOR SELECT USING (TRUE);

CREATE POLICY "Officials read evidence_analysis" ON public.evidence_analysis
    FOR SELECT USING (public.is_official());

CREATE POLICY "Officials read inspections" ON public.inspections
    FOR SELECT USING (public.is_official());

CREATE POLICY "Officials read work_orders" ON public.work_orders
    FOR SELECT USING (public.is_official());

CREATE POLICY "Officials read budgets" ON public.budgets
    FOR SELECT USING (public.is_official());

CREATE POLICY "Officials read maintenance_teams" ON public.maintenance_teams
    FOR SELECT USING (public.is_official());

-- AUDIT LOGS: Read by auditors & admins; insert via service role / backend only; no updates/deletes
CREATE POLICY "Auditors and admins read audit_logs" ON public.audit_logs
    FOR SELECT USING (public.get_my_role() IN ('auditor', 'government_admin'));

-- ============================================================================
-- STORAGE BUCKET FOR EVIDENCE & REPAIR PHOTOS
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'kudla360-evidence',
    'kudla360-evidence',
    TRUE,
    5242880, -- 5 MB limit
    ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Public read evidence images" ON storage.objects
    FOR SELECT USING (bucket_id = 'kudla360-evidence');

CREATE POLICY "Authenticated users upload evidence images" ON storage.objects
    FOR INSERT WITH CHECK (
        bucket_id = 'kudla360-evidence'
        AND auth.role() = 'authenticated'
    );
