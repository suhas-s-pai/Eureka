-- ============================================================================
-- Kudla Nirmaan: Migration 019 - Unified Community Verification Location Targeting
-- ============================================================================
-- Extends find_nearby_eligible_citizens() and submit_community_verification_vote()
-- so eligible citizens can be targeted and vote when an issue falls within 1 km
-- of EITHER their fresh voluntary GPS location (citizen_locations <= 24h) OR
-- any saved frequent/followed location (followed_locations, notify_new_issues = TRUE,
-- effective radius <= 1,000 m).
--
-- Preserves all existing tables, data, RLS policies, self-vote prevention,
-- duplicate-vote prevention, and the 2-distinct-citizen forwarding rule.
-- ============================================================================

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
DECLARE
    v_issue_geog GEOGRAPHY;
    v_capped_radius DOUBLE PRECISION := LEAST(COALESCE(p_radius_meters, 1000), 1000);
BEGIN
    IF p_lat IS NULL OR p_lng IS NULL THEN
        RETURN;
    END IF;

    v_issue_geog := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;

    RETURN QUERY
    WITH combined_matches AS (
        SELECT
            cl.user_id,
            ST_Distance(cl.location_geog, v_issue_geog) AS distance_meters,
            cl.captured_at
        FROM public.citizen_locations cl
        INNER JOIN public.profiles p ON p.id = cl.user_id
        WHERE p.role = 'citizen'
          AND p.account_status = 'active'
          AND (p_reporter_id IS NULL OR cl.user_id <> p_reporter_id)
          AND cl.permission_status = 'granted'
          AND cl.captured_at >= NOW() - (p_max_age_hours || ' hours')::INTERVAL
          AND cl.location_geog IS NOT NULL
          AND ST_DWithin(cl.location_geog, v_issue_geog, v_capped_radius)

        UNION ALL

        SELECT
            fl.user_id,
            ST_Distance(
                COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
                v_issue_geog
            ) AS distance_meters,
            fl.created_at AS captured_at
        FROM public.followed_locations fl
        INNER JOIN public.profiles p ON p.id = fl.user_id
        WHERE p.role = 'citizen'
          AND p.account_status = 'active'
          AND (p_reporter_id IS NULL OR fl.user_id <> p_reporter_id)
          AND COALESCE(fl.notify_new_issues, TRUE) = TRUE
          AND fl.latitude IS NOT NULL
          AND fl.longitude IS NOT NULL
          AND COALESCE(fl.radius_meters, 1000) > 0
          AND ST_DWithin(
              COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
              v_issue_geog,
              LEAST(COALESCE(fl.radius_meters, 1000)::DOUBLE PRECISION, v_capped_radius)
          )
    )
    SELECT DISTINCT ON (cm.user_id)
        cm.user_id,
        cm.distance_meters,
        cm.captured_at
    FROM combined_matches cm
    ORDER BY cm.user_id, cm.distance_meters ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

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
    v_issue_geog GEOGRAPHY;
    v_voter RECORD;
    v_loc RECORD;
    v_followed_dist DOUBLE PRECISION;
    v_dist DOUBLE PRECISION;
    v_has_any_loc BOOLEAN := FALSE;
    v_has_expired_gps BOOLEAN := FALSE;
    v_vote_id UUID;
    v_approvals INTEGER;
    v_rejections INTEGER;
    v_just_forwarded BOOLEAN := FALSE;
    v_new_status TEXT;
    v_new_verif_status TEXT;
    v_capped_radius DOUBLE PRECISION := LEAST(COALESCE(p_radius_meters, 1000), 1000);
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

    v_issue_geog := ST_SetSRID(ST_MakePoint(v_issue.longitude, v_issue.latitude), 4326)::geography;

    -- 1. Check fresh voluntary GPS location (citizen_locations)
    SELECT cl.*,
           ST_Distance(cl.location_geog, v_issue_geog) AS calc_distance
    INTO v_loc
    FROM public.citizen_locations cl
    WHERE cl.user_id = p_voter_user_id;

    IF FOUND AND v_loc.permission_status = 'granted' THEN
        v_has_any_loc := TRUE;
        IF v_loc.captured_at >= NOW() - (p_max_age_hours || ' hours')::INTERVAL THEN
            IF v_loc.calc_distance IS NOT NULL AND v_loc.calc_distance <= v_capped_radius THEN
                v_dist := v_loc.calc_distance;
            END IF;
        ELSE
            v_has_expired_gps := TRUE;
        END IF;
    END IF;

    -- 2. Also check saved followed/frequent locations (<= 1,000 m cap)
    IF v_dist IS NULL THEN
        SELECT MIN(
            ST_Distance(
                COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
                v_issue_geog
            )
        )
        INTO v_followed_dist
        FROM public.followed_locations fl
        WHERE fl.user_id = p_voter_user_id
          AND COALESCE(fl.notify_new_issues, TRUE) = TRUE
          AND fl.latitude IS NOT NULL
          AND fl.longitude IS NOT NULL
          AND COALESCE(fl.radius_meters, 1000) > 0
          AND ST_DWithin(
              COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
              v_issue_geog,
              LEAST(COALESCE(fl.radius_meters, 1000)::DOUBLE PRECISION, v_capped_radius)
          );

        IF v_followed_dist IS NOT NULL THEN
            v_dist := v_followed_dist;
            v_has_any_loc := TRUE;
        ELSE
            IF EXISTS (SELECT 1 FROM public.followed_locations WHERE user_id = p_voter_user_id) THEN
                v_has_any_loc := TRUE;
            END IF;
        END IF;
    END IF;

    IF v_dist IS NULL THEN
        IF NOT v_has_any_loc THEN
            RAISE EXCEPTION 'LOCATION_REQUIRED: Please enable and update your GPS location before voting';
        ELSIF v_has_expired_gps THEN
            RAISE EXCEPTION 'LOCATION_EXPIRED: Your GPS location is older than 24 hours. Please update your location first';
        ELSE
            RAISE EXCEPTION 'OUTSIDE_RADIUS: You must be within 1 km of the reported issue to verify it';
        END IF;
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

REVOKE ALL ON FUNCTION public.find_nearby_eligible_citizens(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_nearby_eligible_citizens(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, UUID, INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.submit_community_verification_vote(UUID, UUID, TEXT, DOUBLE PRECISION, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_community_verification_vote(UUID, UUID, TEXT, DOUBLE PRECISION, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';
