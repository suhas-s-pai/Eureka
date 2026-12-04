-- ============================================================================
-- KudlaNirmaan: Migration 010 - GPS-Based Community Issue Verification System
-- ============================================================================
-- Safe, idempotent migration. Preserves all existing tables, data, and RLS.

-- 1. CITIZEN LOCATIONS (One latest voluntary GPS record per citizen; no history)
CREATE TABLE IF NOT EXISTS public.citizen_locations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    location_geog GEOGRAPHY(Point, 4326),
    accuracy_meters DOUBLE PRECISION CHECK (accuracy_meters IS NULL OR accuracy_meters >= 0),
    permission_status TEXT NOT NULL DEFAULT 'granted' CHECK (
        permission_status IN ('granted', 'denied', 'prompt', 'unavailable')
    ),
    captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_citizen_locations_geog
    ON public.citizen_locations USING GIST (location_geog);
CREATE INDEX IF NOT EXISTS idx_citizen_locations_captured_at
    ON public.citizen_locations (captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_citizen_locations_lat_lng
    ON public.citizen_locations (latitude, longitude);

DROP TRIGGER IF EXISTS trg_citizen_locations_geog ON public.citizen_locations;
CREATE TRIGGER trg_citizen_locations_geog
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.citizen_locations
    FOR EACH ROW EXECUTE FUNCTION public.sync_geog_point();

DROP TRIGGER IF EXISTS trg_citizen_locations_updated_at ON public.citizen_locations;
CREATE TRIGGER trg_citizen_locations_updated_at
    BEFORE UPDATE ON public.citizen_locations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.citizen_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Citizens read own location" ON public.citizen_locations;
CREATE POLICY "Citizens read own location" ON public.citizen_locations
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Citizens insert own location" ON public.citizen_locations;
CREATE POLICY "Citizens insert own location" ON public.citizen_locations
    FOR INSERT WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role = 'citizen' AND p.account_status = 'active'
        )
    );

DROP POLICY IF EXISTS "Citizens update own location" ON public.citizen_locations;
CREATE POLICY "Citizens update own location" ON public.citizen_locations
    FOR UPDATE USING (auth.uid() = user_id)
    WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role = 'citizen' AND p.account_status = 'active'
        )
    );

-- 2. EXTEND MASTER_ISSUES & REPORTS FOR COMMUNITY VERIFICATION METADATA
ALTER TABLE public.master_issues
    ADD COLUMN IF NOT EXISTS primary_reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS community_approval_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS community_rejection_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS community_verification_started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS community_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS forwarded_to_government_at TIMESTAMPTZ;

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
            'field_verified',
            'disputed',
            'rejected'
        )
    );

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS community_approval_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS community_rejection_count INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS community_verification_started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS community_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS forwarded_to_government_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_master_issues_verification_status
    ON public.master_issues (verification_status, forwarded_to_government_at);

-- 3. COMMUNITY VERIFICATION REQUESTS (Assigned to eligible nearby citizens)
CREATE TABLE IF NOT EXISTS public.community_verification_requests (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    report_id UUID NOT NULL REFERENCES public.reports(id) ON DELETE CASCADE,
    citizen_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    distance_meters DOUBLE PRECISION NOT NULL CHECK (distance_meters >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ,
    UNIQUE (master_issue_id, citizen_user_id)
);

CREATE INDEX IF NOT EXISTS idx_cv_requests_citizen
    ON public.community_verification_requests (citizen_user_id, status, created_at DESC);

ALTER TABLE public.community_verification_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Citizens read own verification requests" ON public.community_verification_requests;
CREATE POLICY "Citizens read own verification requests" ON public.community_verification_requests
    FOR SELECT USING (
        auth.uid() = citizen_user_id
        OR public.get_my_role() IN ('government_admin', 'department_officer')
    );

-- 4. COMMUNITY VERIFICATION VOTES (Final, auditable, one per citizen per issue)
CREATE TABLE IF NOT EXISTS public.community_verification_votes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    master_issue_id UUID NOT NULL REFERENCES public.master_issues(id) ON DELETE CASCADE,
    report_id UUID REFERENCES public.reports(id) ON DELETE CASCADE,
    voter_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('APPROVE', 'REJECT')),
    distance_meters DOUBLE PRECISION,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (master_issue_id, voter_user_id)
);

CREATE INDEX IF NOT EXISTS idx_cv_votes_issue
    ON public.community_verification_votes (master_issue_id, decision);

DROP TRIGGER IF EXISTS trg_cv_votes_updated_at ON public.community_verification_votes;
CREATE TRIGGER trg_cv_votes_updated_at
    BEFORE UPDATE ON public.community_verification_votes
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.community_verification_votes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read own or gov verification votes" ON public.community_verification_votes;
CREATE POLICY "Read own or gov verification votes" ON public.community_verification_votes
    FOR SELECT USING (
        auth.uid() = voter_user_id
        OR public.get_my_role() IN ('government_admin', 'department_officer')
    );

-- 5. EXTEND NOTIFICATIONS FOR COMMUNITY VERIFICATION & DUPLICATE PROTECTION
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_type_check CHECK (
        type IN (
            'info',
            'verification',
            'community_verification_request',
            'community_verified',
            'government_forwarded',
            'repair',
            'emergency',
            'reward'
        )
    );

-- Prevent duplicate community verification request notifications per user & issue
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_cv_request
    ON public.notifications (user_id, related_issue_id, type)
    WHERE type = 'community_verification_request' AND related_issue_id IS NOT NULL;

-- Prevent duplicate forwarding notifications per user & issue
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_gov_forward
    ON public.notifications (user_id, related_issue_id, type)
    WHERE type = 'government_forwarded' AND related_issue_id IS NOT NULL;

-- 6. SERVER-SIDE PROXIMITY MATCHING RPC (PostGIS, exact 1000m default)
CREATE OR REPLACE FUNCTION public.find_nearby_eligible_citizens(
    p_lat DOUBLE PRECISION,
    p_lng DOUBLE PRECISION,
    p_radius_meters DOUBLE PRECISION DEFAULT 1000,
    p_reporter_id UUID DEFAULT NULL,
    p_max_age_hours INTEGER DEFAULT 24
)
RETURNS TABLE (
    user_id UUID,
    distance_meters DOUBLE PRECISION,
    captured_at TIMESTAMPTZ
) AS $$
BEGIN
    RETURN QUERY
    SELECT
        cl.user_id,
        ST_Distance(
            cl.location_geog,
            ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
        ) AS distance_meters,
        cl.captured_at
    FROM public.citizen_locations cl
    INNER JOIN public.profiles p ON p.id = cl.user_id
    WHERE p.role = 'citizen'
      AND p.account_status = 'active'
      AND (p_reporter_id IS NULL OR cl.user_id <> p_reporter_id)
      AND cl.permission_status = 'granted'
      AND cl.captured_at >= NOW() - (p_max_age_hours || ' hours')::INTERVAL
      AND cl.location_geog IS NOT NULL
      AND ST_DWithin(
          cl.location_geog,
          ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
          p_radius_meters
      )
    ORDER BY distance_meters ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- 7. ATOMIC, CONCURRENCY-SAFE VOTE SUBMISSION & 2-APPROVAL FORWARDING RPC
CREATE OR REPLACE FUNCTION public.submit_community_verification_vote(
    p_master_issue_id UUID,
    p_voter_user_id UUID,
    p_decision TEXT,
    p_radius_meters DOUBLE PRECISION DEFAULT 1000,
    p_max_age_hours INTEGER DEFAULT 24
)
RETURNS TABLE (
    vote_id UUID,
    decision TEXT,
    approval_count INTEGER,
    rejection_count INTEGER,
    issue_status TEXT,
    verification_status TEXT,
    just_forwarded BOOLEAN,
    distance_meters DOUBLE PRECISION
) AS $$
DECLARE
    v_issue RECORD;
    v_voter RECORD;
    v_loc RECORD;
    v_dist DOUBLE PRECISION;
    v_vote_id UUID;
    v_approvals INTEGER;
    v_rejections INTEGER;
    v_just_forwarded BOOLEAN := FALSE;
    v_new_status TEXT;
    v_new_verif_status TEXT;
BEGIN
    IF p_decision NOT IN ('APPROVE', 'REJECT') THEN
        RAISE EXCEPTION 'INVALID_DECISION: Decision must be APPROVE or REJECT';
    END IF;

    -- Verify voter is an active citizen
    SELECT id, role, account_status INTO v_voter
    FROM public.profiles
    WHERE id = p_voter_user_id;

    IF NOT FOUND OR v_voter.role <> 'citizen' OR v_voter.account_status <> 'active' THEN
        RAISE EXCEPTION 'INELIGIBLE_VOTER: Only active citizens may submit community verification votes';
    END IF;

    -- Lock master_issues row to serialize concurrent votes
    SELECT * INTO v_issue
    FROM public.master_issues
    WHERE id = p_master_issue_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ISSUE_NOT_FOUND: Master issue not found';
    END IF;

    -- Prevent self-approval by primary reporter or any linked report's reporter
    IF v_issue.primary_reporter_id = p_voter_user_id OR EXISTS (
        SELECT 1 FROM public.reports r
        WHERE r.master_issue_id = p_master_issue_id
          AND r.reporter_id = p_voter_user_id
    ) THEN
        RAISE EXCEPTION 'SELF_VOTE_FORBIDDEN: You cannot verify your own infrastructure report';
    END IF;

    -- Prevent duplicate vote
    IF EXISTS (
        SELECT 1 FROM public.community_verification_votes v
        WHERE v.master_issue_id = p_master_issue_id
          AND v.voter_user_id = p_voter_user_id
    ) THEN
        RAISE EXCEPTION 'DUPLICATE_VOTE: You have already submitted your decision for this report';
    END IF;

    -- Verify voter has a fresh location within radius
    SELECT cl.*,
           ST_Distance(
               cl.location_geog,
               ST_SetSRID(ST_MakePoint(v_issue.longitude, v_issue.latitude), 4326)::geography
           ) AS calc_distance
    INTO v_loc
    FROM public.citizen_locations cl
    WHERE cl.user_id = p_voter_user_id;

    IF NOT FOUND OR v_loc.permission_status <> 'granted' THEN
        RAISE EXCEPTION 'LOCATION_REQUIRED: Please enable and update your GPS location before voting';
    END IF;

    IF v_loc.captured_at < NOW() - (p_max_age_hours || ' hours')::INTERVAL THEN
        RAISE EXCEPTION 'LOCATION_EXPIRED: Your GPS location is older than 24 hours. Please update your location first';
    END IF;

    v_dist := v_loc.calc_distance;
    IF v_dist IS NULL OR v_dist > p_radius_meters THEN
        RAISE EXCEPTION 'OUTSIDE_RADIUS: You must be within 1 km of the reported issue to verify it';
    END IF;

    -- Insert final vote
    INSERT INTO public.community_verification_votes (
        master_issue_id,
        voter_user_id,
        decision,
        distance_meters
    )
    VALUES (
        p_master_issue_id,
        p_voter_user_id,
        p_decision,
        v_dist
    )
    RETURNING id INTO v_vote_id;

    -- Update matching request row if present
    UPDATE public.community_verification_requests
    SET status = CASE WHEN p_decision = 'APPROVE' THEN 'approved' ELSE 'rejected' END,
        responded_at = NOW()
    WHERE master_issue_id = p_master_issue_id
      AND citizen_user_id = p_voter_user_id;

    -- Recalculate exact counts from persisted votes
    SELECT
        COUNT(*) FILTER (WHERE v.decision = 'APPROVE')::INTEGER,
        COUNT(*) FILTER (WHERE v.decision = 'REJECT')::INTEGER
    INTO v_approvals, v_rejections
    FROM public.community_verification_votes v
    WHERE v.master_issue_id = p_master_issue_id;

    v_new_status := v_issue.status;
    v_new_verif_status := v_issue.verification_status;

    -- Automatic Two-Approval Forwarding Rule (fires at most once)
    IF v_approvals >= 2
       AND v_issue.forwarded_to_government_at IS NULL
       AND v_issue.status = 'community_verification' THEN
        v_new_status := 'under_analysis';
        v_new_verif_status := 'community_verified';
        v_just_forwarded := TRUE;

        UPDATE public.master_issues
        SET community_approval_count = v_approvals,
            community_rejection_count = v_rejections,
            status = v_new_status,
            verification_status = v_new_verif_status,
            community_verified_at = NOW(),
            forwarded_to_government_at = NOW()
        WHERE id = p_master_issue_id;

        UPDATE public.reports
        SET community_approval_count = v_approvals,
            community_rejection_count = v_rejections,
            status = v_new_status,
            verification_status = 'verified',
            community_verified_at = NOW(),
            forwarded_to_government_at = NOW()
        WHERE master_issue_id = p_master_issue_id;
    ELSE
        UPDATE public.master_issues
        SET community_approval_count = v_approvals,
            community_rejection_count = v_rejections
        WHERE id = p_master_issue_id;

        UPDATE public.reports
        SET community_approval_count = v_approvals,
            community_rejection_count = v_rejections
        WHERE master_issue_id = p_master_issue_id;
    END IF;

    RETURN QUERY SELECT
        v_vote_id,
        p_decision,
        v_approvals,
        v_rejections,
        v_new_status,
        v_new_verif_status,
        v_just_forwarded,
        v_dist;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grants
GRANT SELECT, INSERT, UPDATE ON TABLE public.citizen_locations TO authenticated;
GRANT SELECT ON TABLE public.community_verification_requests TO authenticated;
GRANT SELECT ON TABLE public.community_verification_votes TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION public.find_nearby_eligible_citizens(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_community_verification_vote(UUID, UUID, TEXT, DOUBLE PRECISION, INTEGER) TO service_role;
