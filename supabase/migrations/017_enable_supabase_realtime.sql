-- ============================================================================
-- Kudla Nirmaan: Migration 017 - Enable Supabase Realtime Publication & Replica Identity
-- ============================================================================
-- Adds existing workflow tables to the `supabase_realtime` publication so
-- PostgreSQL changes (INSERT, UPDATE, DELETE) stream immediately over WebSockets
-- to authorized Citizen, Government, and Field Engineer views (subject to RLS).
--
-- Safe & idempotent: preserves all tables, data, and RLS policies.
-- ============================================================================

DO $$
DECLARE
    v_table TEXT;
    v_tables TEXT[] := ARRAY[
        'master_issues',
        'reports',
        'report_media',
        'notifications',
        'community_verification_requests',
        'community_verification_votes',
        'community_validations',
        'followed_locations',
        'inspections',
        'work_orders',
        'audit_logs',
        'field_verification_requests'
    ];
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_table IN ARRAY v_tables LOOP
            IF to_regclass('public.' || v_table) IS NOT NULL THEN
                BEGIN
                    EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
                EXCEPTION
                    WHEN duplicate_object THEN NULL;
                END;
            END IF;
        END LOOP;
    END IF;
END $$;

-- Ensure UPDATE/DELETE Realtime filters retain row context (user_id / master_issue_id / entity_type)
DO $$
DECLARE
    v_table TEXT;
    v_replica_tables TEXT[] := ARRAY[
        'notifications',
        'community_verification_requests',
        'community_verification_votes',
        'master_issues',
        'reports',
        'field_verification_requests',
        'inspections',
        'work_orders'
    ];
BEGIN
    FOREACH v_table IN ARRAY v_replica_tables LOOP
        IF to_regclass('public.' || v_table) IS NOT NULL THEN
            EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_table);
        END IF;
    END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
