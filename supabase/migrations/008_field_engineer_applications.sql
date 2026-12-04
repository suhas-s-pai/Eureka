-- ============================================================================
-- KudlaNirmaan: Migration 008 - Field Engineer Applications & Dual Role Requests
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS public.field_eng_app_seq START 1001;

CREATE TABLE IF NOT EXISTS public.field_engineer_applications (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    application_code TEXT NOT NULL UNIQUE DEFAULT ('FEA-' || nextval('public.field_eng_app_seq')::TEXT),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    contact_number TEXT NOT NULL,
    qualification TEXT NOT NULL,
    specialization TEXT NOT NULL,
    years_of_experience INTEGER NOT NULL DEFAULT 0 CHECK (years_of_experience >= 0),
    license_number TEXT,
    service_area TEXT NOT NULL,
    previous_experience TEXT NOT NULL,
    technical_skills TEXT NOT NULL,
    description TEXT NOT NULL,
    document_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
        status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'SUSPENDED')
    ),
    government_feedback TEXT,
    rejection_reason TEXT,
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevent duplicate active (PENDING / UNDER_REVIEW / APPROVED) Field Engineer applications per citizen
-- Rejected applications allow the citizen to apply again.
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_engineer_app
    ON public.field_engineer_applications (user_id)
    WHERE status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED');

CREATE TRIGGER trg_field_eng_apps_updated_at
    BEFORE UPDATE ON public.field_engineer_applications
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Grants & Row Level Security
GRANT USAGE, SELECT ON SEQUENCE public.field_eng_app_seq TO authenticated, service_role;
GRANT ALL ON TABLE public.field_engineer_applications TO service_role;
REVOKE ALL ON TABLE public.field_engineer_applications FROM PUBLIC, anon;
GRANT SELECT, INSERT ON TABLE public.field_engineer_applications TO authenticated;

ALTER TABLE public.field_engineer_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Citizens view own engineer applications" ON public.field_engineer_applications;
CREATE POLICY "Citizens view own engineer applications" ON public.field_engineer_applications
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id OR public.get_my_role() IN ('government_admin', 'department_officer'));

DROP POLICY IF EXISTS "Citizens submit own pending engineer application" ON public.field_engineer_applications;
CREATE POLICY "Citizens submit own pending engineer application" ON public.field_engineer_applications
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id AND status = 'PENDING');

DROP POLICY IF EXISTS "Admins manage engineer applications" ON public.field_engineer_applications;
CREATE POLICY "Admins manage engineer applications" ON public.field_engineer_applications
    FOR UPDATE
    TO authenticated
    USING (public.get_my_role() IN ('government_admin', 'department_officer'));
