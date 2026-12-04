-- ============================================================================
-- KudlaNirmaan: Migration 003 - Field Engineer Requests, Team Members,
-- Reward Configurations, Engineer Blocking, and Work Order Lifecycle Fields
-- ============================================================================

-- 1. Support engineer blocking reason & timestamp without deleting records
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS block_reason TEXT,
    ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;

-- 2. Optional explicit title on citizen reports
ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS title TEXT;

-- 3. Rich metadata on notifications (e.g., completion photo URL, reward points)
ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 4. Additional lifecycle fields on work_orders
ALTER TABLE public.work_orders
    ADD COLUMN IF NOT EXISTS instructions TEXT,
    ADD COLUMN IF NOT EXISTS required_equipment TEXT,
    ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- Expand work_orders status check to support full KudlaNirmaan workflow states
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
            'awaiting_repair_verification',
            'awaiting_government_approval',
            'approved',
            'resolved',
            'rejected',
            'reopened',
            'cancelled'
        )
    );

-- 5. Team Members (Links worker/contractor profiles to maintenance_teams)
CREATE TABLE IF NOT EXISTS public.team_members (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    team_id UUID NOT NULL REFERENCES public.maintenance_teams(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    role_in_team TEXT NOT NULL DEFAULT 'member' CHECK (role_in_team IN ('leader', 'member')),
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (team_id, user_id)
);

-- 6. Field Engineer Verification Requests (Separate from Repair Work Orders)
CREATE TABLE IF NOT EXISTS public.field_verification_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    engineer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    instructions TEXT,
    deadline DATE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_review', 'completed', 'cancelled')),
    inspection_id UUID REFERENCES public.inspections(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Configurable Reward Rules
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

-- Prevent duplicate reward payouts for the same report & rule
ALTER TABLE public.reward_transactions
    ADD COLUMN IF NOT EXISTS rule_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_unique_report_rule
    ON public.reward_transactions (user_id, related_report_id, rule_key)
    WHERE related_report_id IS NOT NULL AND rule_key IS NOT NULL;

-- 8. RLS for new tables
ALTER TABLE public.team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_verification_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reward_configurations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Officials read team_members" ON public.team_members
    FOR SELECT USING (public.is_official());

CREATE POLICY "Officials read verification requests" ON public.field_verification_requests
    FOR SELECT USING (public.is_official());

CREATE POLICY "Public read reward_configurations" ON public.reward_configurations
    FOR SELECT USING (TRUE);
