-- ============================================================================
-- Kudla Nirmaan: Migration 018 - Add General Infrastructure Department
-- ============================================================================
-- Ensures the "General Infrastructure" department exists in public.departments
-- cleanly without duplicates and without altering existing department IDs or
-- existing engineer/issue relationships.
--
-- Safe & idempotent: handles both initial schema (001) and extended directory
-- columns from migration 005 if present.
-- ============================================================================

DO $$
DECLARE
    v_existing_id UUID;
    v_has_extended_cols BOOLEAN;
BEGIN
    SELECT id INTO v_existing_id
    FROM public.departments
    WHERE LOWER(TRIM(name)) = 'general infrastructure'
       OR UPPER(TRIM(code)) = 'DEPT-GEN-INFRA'
    LIMIT 1;

    IF v_existing_id IS NULL THEN
        SELECT EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = 'departments'
              AND column_name = 'department_category'
        ) INTO v_has_extended_cols;

        IF v_has_extended_cols THEN
            INSERT INTO public.departments (
                id,
                name,
                code,
                description,
                head_officer_name,
                contact_email,
                contact_phone,
                is_active,
                parent_authority,
                department_category,
                infrastructure_categories,
                responsibilities,
                office_address,
                working_hours,
                escalation_authority
            ) VALUES (
                '11111111-1111-1111-1111-111111111112',
                'General Infrastructure',
                'DEPT-GEN-INFRA',
                'Multi-domain civic infrastructure maintenance, public amenities, signage, railings, and general municipal works.',
                'Executive Engineer (General Infrastructure)',
                'geninfra@kudla360.demo',
                '+91-824-2220112',
                TRUE,
                'Mangaluru City Corporation',
                'other_infrastructure',
                ARRAY['other-infrastructure', 'public-building-damage', 'damaged-footpaths'],
                'General civic infrastructure assets, municipal street furniture, railings, civic buildings, and cross-functional municipal works.',
                'General Infrastructure Cell, MCC, Mangaluru',
                'Mon–Sat 10:00–17:30',
                'Chief Engineer, MCC'
            )
            ON CONFLICT DO NOTHING;
        ELSE
            INSERT INTO public.departments (
                id,
                name,
                code,
                description,
                head_officer_name,
                contact_email,
                contact_phone,
                is_active
            ) VALUES (
                '11111111-1111-1111-1111-111111111112',
                'General Infrastructure',
                'DEPT-GEN-INFRA',
                'Multi-domain civic infrastructure maintenance, public amenities, signage, railings, and general municipal works.',
                'Executive Engineer (General Infrastructure)',
                'geninfra@kudla360.demo',
                '+91-824-2220112',
                TRUE
            )
            ON CONFLICT DO NOTHING;
        END IF;
    ELSE
        -- Ensure existing General Infrastructure record is active if previously deactivated
        UPDATE public.departments
        SET is_active = TRUE
        WHERE id = v_existing_id
          AND is_active IS DISTINCT FROM TRUE;
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
