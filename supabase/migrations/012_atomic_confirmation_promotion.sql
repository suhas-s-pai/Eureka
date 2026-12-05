-- ============================================================================
-- KudlaNirmaan: Migration 012 - Atomic 2-Distinct-Citizen Confirmation Promotion
-- Promotes a master issue and its linked community_verification reports
-- inside a single transaction once >= 2 distinct non-null reporter_ids exist.
-- ============================================================================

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
        RAISE EXCEPTION 'Master issue % not found', p_master_issue_id
            USING ERRCODE = 'P0002';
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
        RETURN QUERY SELECT
            FALSE,
            FALSE,
            v_distinct_count,
            v_master.status;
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
    SET
        status = 'under_analysis',
        updated_at = NOW()
    WHERE master_issue_id = p_master_issue_id
      AND status = 'community_verification';

    RETURN QUERY SELECT
        TRUE,
        TRUE,
        v_distinct_count,
        'under_analysis'::TEXT;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.promote_master_issue_if_confirmed(UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_master_issue_if_confirmed(UUID, TIMESTAMPTZ) TO service_role;
