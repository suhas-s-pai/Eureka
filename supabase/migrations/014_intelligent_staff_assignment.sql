-- ============================================================================
-- Kudla Nirmaan: Migration 014 - Intelligent Staff Assignment & Atomic Capacity
-- Extends profiles, maintenance_teams, team_members, and field_verification_requests.
-- Adds true transactional atomic reservation & release RPCs + RLS updates.
-- ============================================================================

-- 1. Extend profiles for jurisdiction IDs, skills, and capacity controls
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS assigned_jurisdiction_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS max_active_assignments INTEGER NOT NULL DEFAULT 5 CHECK (max_active_assignments >= 1 AND max_active_assignments <= 50),
    ADD COLUMN IF NOT EXISTS active_assignments_count INTEGER NOT NULL DEFAULT 0 CHECK (active_assignments_count >= 0);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_availability_status_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_availability_status_check CHECK (
        availability_status IS NULL OR availability_status IN ('available', 'busy', 'unavailable', 'on_site', 'on_leave')
    );

-- 2. Extend maintenance_teams for jurisdiction mapping & minimum worker rules
ALTER TABLE public.maintenance_teams
    ADD COLUMN IF NOT EXISTS leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS jurisdiction_id UUID REFERENCES public.jurisdictions(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS service_areas TEXT[] NOT NULL DEFAULT '{}'::text[],
    ADD COLUMN IF NOT EXISTS required_min_workers INTEGER NOT NULL DEFAULT 1 CHECK (required_min_workers >= 1);

-- 3. Extend team_members with availability status, department, and skills
ALTER TABLE public.team_members
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'committed', 'on_leave', 'blocked')),
    ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}'::text[];

-- 4. Extend field_verification_requests for Workflow A & Workflow B + atomic reservation tracking
ALTER TABLE public.field_verification_requests
    ALTER COLUMN engineer_id DROP NOT NULL;

ALTER TABLE public.field_verification_requests
    ADD COLUMN IF NOT EXISTS assignment_kind TEXT NOT NULL DEFAULT 'verification' CHECK (assignment_kind IN ('verification', 'additional_info')),
    ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES public.maintenance_teams(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS team_leader_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS required_workers INTEGER NOT NULL DEFAULT 1 CHECK (required_workers >= 1),
    ADD COLUMN IF NOT EXISTS assigned_worker_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
    ADD COLUMN IF NOT EXISTS requested_info_details TEXT,
    ADD COLUMN IF NOT EXISTS progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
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

CREATE INDEX IF NOT EXISTS idx_fvr_team_leader_status
    ON public.field_verification_requests (team_leader_id, status)
    WHERE team_leader_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fvr_assigned_workers_gin
    ON public.field_verification_requests USING GIN (assigned_worker_ids);

CREATE INDEX IF NOT EXISTS idx_fvr_master_issue_kind
    ON public.field_verification_requests (master_issue_id, assignment_kind, status);

-- 5. Update RLS policies so assigned Team Leaders, Field Engineers, AND assigned team workers see only own tasks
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

DROP POLICY IF EXISTS "Engineer updates own task or gov reviews" ON public.field_verification_requests;
DROP POLICY IF EXISTS "Assigned staff or gov updates verification requests" ON public.field_verification_requests;
CREATE POLICY "Assigned staff or gov updates verification requests" ON public.field_verification_requests
    FOR UPDATE
    TO authenticated
    USING (
        auth.uid() = engineer_id
        OR auth.uid() = team_leader_id
        OR public.get_my_role() IN ('government_admin', 'department_officer')
    );

-- 6. Idempotent Capacity Release RPC (guarantees capacity & workers are released at most once)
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

-- 7. Atomic Transactional Assignment RPC for Workflow A (Proceed for Verification -> Team Leader)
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

    -- Block if an active work order is already underway (never silently supersede work orders)
    SELECT COUNT(*)::INTEGER INTO v_active_wo_cnt
    FROM public.work_orders
    WHERE master_issue_id = p_master_issue_id
      AND status IN ('awaiting_approval', 'work_order_created', 'assigned', 'accepted', 'in_progress', 'work_submitted', 'repair_completed', 'verification_pending', 'awaiting_repair_verification', 'awaiting_government_approval');

    IF v_active_wo_cnt > 0 THEN
        RETURN QUERY SELECT FALSE, 'Active work order exists for this issue; manage completion or cancellation directly', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    -- Inspect existing active verification requests BEFORE mutating anything
    SELECT ARRAY_AGG(id) INTO v_conflict_ids
    FROM public.field_verification_requests
    WHERE master_issue_id = p_master_issue_id
      AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted');

    IF v_conflict_ids IS NOT NULL AND array_length(v_conflict_ids, 1) > 0 AND NOT COALESCE(p_allow_reassignment, FALSE) THEN
        RETURN QUERY SELECT FALSE, 'Duplicate active assignment prevented for this issue', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    -- Validate all new assignment requirements BEFORE cancelling any existing assignment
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

    -- Verify team leader membership / leadership on this team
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

    -- Department restriction check (issue/category default vs team & leader)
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

    -- Jurisdiction restriction check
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

    -- Skills compatibility check when category & skill metadata exist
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

    -- Leader capacity check (excluding v_conflict_ids only when reassignment is authorized)
    SELECT COUNT(*)::INTEGER INTO v_active_leader_cnt
    FROM public.field_verification_requests
    WHERE (team_leader_id = p_team_leader_id OR engineer_id = p_team_leader_id)
      AND status IN ('pending', 'assigned', 'accepted', 'in_progress', 'in_review', 'findings_submitted', 'report_submitted')
      AND (NOT COALESCE(p_allow_reassignment, FALSE) OR v_conflict_ids IS NULL OR NOT (id = ANY(v_conflict_ids)));

    IF v_active_leader_cnt >= COALESCE(v_leader.max_active_assignments, 5) THEN
        RETURN QUERY SELECT FALSE, 'Team leader at maximum assignment capacity', NULL::UUID, NULL::TEXT, '{}'::uuid[];
        RETURN;
    END IF;

    -- Team capacity check (including active work orders, repair requests, and verification requests)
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

    -- Lock eligible workers inside transaction & verify sufficient available workers BEFORE mutating anything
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

    -- All validations passed: NOW release & supersede previous active requests if reassigning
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

-- 8. Atomic Transactional Assignment RPC for Workflow B (Request Additional Info -> Field Engineer)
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

    -- Validate all new Field Engineer requirements BEFORE mutating any prior request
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

    -- All validations passed: NOW release & cancel previous active assignments if reassigning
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
