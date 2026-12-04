-- ============================================================================
-- KudlaNirmaan: Migration 004 - Google Auth Profile Safety,
-- Repair Team Applications, Team Leader Suspension, & Verification Statuses
-- ============================================================================

-- 1. Harden handle_new_user() for Google OAuth + Email/Password coexistence
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, email, phone, role, locality, account_status)
    VALUES (
        NEW.id,
        COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
        NEW.email,
        NEW.raw_user_meta_data->>'phone',
        'citizen',
        COALESCE(NEW.raw_user_meta_data->>'locality', 'Mangalore'),
        'active'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
EXCEPTION WHEN unique_violation THEN
    -- Prevent duplicate profile errors if email already exists
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 2. Extend maintenance_teams for approved Repair Teams
ALTER TABLE public.maintenance_teams
    ADD COLUMN IF NOT EXISTS leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS category TEXT,
    ADD COLUMN IF NOT EXISTS service_area TEXT,
    ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS suspension_reason TEXT;

-- 3. Repair Team Applications Table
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

-- Prevent duplicate active (PENDING / UNDER_REVIEW / APPROVED) applications per citizen
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_team_app
    ON public.repair_team_applications (user_id)
    WHERE status IN ('PENDING', 'UNDER_REVIEW', 'APPROVED');

CREATE TRIGGER trg_repair_team_apps_updated_at
    BEFORE UPDATE ON public.repair_team_applications
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Expand work_orders status constraint to include verification_pending, completed, rework_required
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

-- 5. RLS for repair_team_applications
ALTER TABLE public.repair_team_applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Citizens view own team applications" ON public.repair_team_applications
    FOR SELECT USING (auth.uid() = user_id OR public.get_my_role() IN ('government_admin', 'department_officer'));

CREATE POLICY "Citizens submit own pending team application" ON public.repair_team_applications
    FOR INSERT WITH CHECK (auth.uid() = user_id AND status = 'PENDING');

CREATE POLICY "Admins manage team applications" ON public.repair_team_applications
    FOR UPDATE USING (public.get_my_role() IN ('government_admin', 'department_officer'));
