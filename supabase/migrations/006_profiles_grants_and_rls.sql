-- ============================================================================
-- KudlaNirmaan: Migration 006 - PostgreSQL Table GRANTs & Hardened Profiles RLS
-- Fixes: 42501: permission denied for table profiles
-- ============================================================================

-- 1. Ensure schema usage & sequence access for authenticated and service_role
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

-- 2. Service role (used by Express backend) gets full table privileges
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- 3. Profiles table: Revoke anon/public access; grant least-privilege to authenticated
REVOKE ALL ON TABLE public.profiles FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.profiles TO authenticated;

-- 4. Grant authenticated role table access for app tables (RLS enforces row-level security)
GRANT SELECT ON TABLE
    public.departments,
    public.jurisdictions,
    public.issue_categories,
    public.infrastructure_assets,
    public.master_issues,
    public.risk_assessments,
    public.scoring_configurations,
    public.scoring_criteria,
    public.reward_configurations,
    public.reward_transactions
TO authenticated;

GRANT SELECT, INSERT ON TABLE
    public.reports,
    public.report_media,
    public.community_validations,
    public.repair_team_applications
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.notifications,
    public.followed_locations
TO authenticated;

-- 5. Security-definer helpers (safe against RLS recursion)
CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS TEXT AS $$
    SELECT role FROM public.profiles WHERE id = auth.uid();
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_my_account_status()
RETURNS TEXT AS $$
    SELECT account_status FROM public.profiles WHERE id = auth.uid();
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_my_department_id()
RETURNS UUID AS $$
    SELECT department_id FROM public.profiles WHERE id = auth.uid();
$$ LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public;

-- 6. Recreate profiles RLS policies cleanly
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can insert own citizen profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own non-role fields" ON public.profiles;
DROP POLICY IF EXISTS "Admins manage all profiles" ON public.profiles;

-- Authenticated users can SELECT only their own profile (admins can view all)
CREATE POLICY "Users can view own profile" ON public.profiles
    FOR SELECT
    TO authenticated
    USING (auth.uid() = id OR public.get_my_role() = 'government_admin');

-- Authenticated users can INSERT only their own citizen profile (never privileged roles)
CREATE POLICY "Users can insert own citizen profile" ON public.profiles
    FOR INSERT
    TO authenticated
    WITH CHECK (
        auth.uid() = id
        AND role = 'citizen'
        AND account_status = 'active'
        AND department_id IS NULL
    );

-- Authenticated users can UPDATE only permitted non-privileged fields on their own profile
CREATE POLICY "Users can update own non-role fields" ON public.profiles
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = id)
    WITH CHECK (
        auth.uid() = id
        AND role IS NOT DISTINCT FROM public.get_my_role()
        AND account_status IS NOT DISTINCT FROM public.get_my_account_status()
        AND department_id IS NOT DISTINCT FROM public.get_my_department_id()
    );

-- Government administrators can manage all profiles
CREATE POLICY "Admins manage all profiles" ON public.profiles
    FOR ALL
    TO authenticated
    USING (public.get_my_role() = 'government_admin')
    WITH CHECK (public.get_my_role() = 'government_admin');
