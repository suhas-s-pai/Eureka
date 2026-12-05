-- ============================================================================
-- Kudla Nirmaan: Read-Only Live Supabase Schema Diagnostic Script
-- Safe to run anytime in Supabase SQL Editor. Performs zero mutations.
-- ============================================================================

-- 1. Check presence of all expected public tables
WITH expected(table_name) AS (
    VALUES
        ('profiles'),
        ('departments'),
        ('jurisdictions'),
        ('issue_categories'),
        ('master_issues'),
        ('reports'),
        ('maintenance_teams'),
        ('team_skills'),
        ('team_members'),
        ('repair_team_applications'),
        ('field_engineer_applications'),
        ('field_verification_requests'),
        ('inspections'),
        ('work_orders'),
        ('work_order_assignments'),
        ('repair_requests'),
        ('budgets'),
        ('maintenance_expenditures'),
        ('citizen_locations'),
        ('community_verification_requests'),
        ('community_verification_votes'),
        ('notifications'),
        ('followed_locations'),
        ('device_tokens'),
        ('fcm_delivery_logs'),
        ('highway_corridors'),
        ('department_jurisdiction_map'),
        ('jurisdiction_boundary_versions'),
        ('routing_records'),
        ('reward_configurations'),
        ('audit_logs')
)
SELECT
    e.table_name,
    (t.tablename IS NOT NULL) AS exists_in_public
FROM expected e
LEFT JOIN pg_tables t
    ON t.schemaname = 'public' AND t.tablename = e.table_name
ORDER BY exists_in_public, e.table_name;

-- 2. Check critical columns on master_issues, profiles, maintenance_teams, notifications
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
      'master_issues',
      'profiles',
      'maintenance_teams',
      'team_members',
      'field_verification_requests',
      'inspections',
      'notifications',
      'device_tokens'
  )
ORDER BY table_name, ordinal_position;

-- 3. Check foreign key relationships required by PostgREST joins
SELECT
    tc.table_name,
    kcu.column_name,
    ccu.table_name AS foreign_table_name,
    ccu.column_name AS foreign_column_name,
    tc.constraint_name
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
    ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
WHERE tc.constraint_type = 'FOREIGN KEY'
  AND tc.table_schema = 'public'
  AND tc.table_name IN (
      'maintenance_teams',
      'team_members',
      'field_verification_requests',
      'inspections',
      'repair_requests',
      'device_tokens'
  )
ORDER BY tc.table_name, kcu.column_name;

-- 4. Check CHECK constraints on master_issues, reports, notifications
SELECT
    rel.relname AS table_name,
    con.conname AS constraint_name,
    pg_get_constraintdef(con.oid) AS definition
FROM pg_constraint con
JOIN pg_class rel ON rel.oid = con.conrelid
JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
WHERE nsp.nspname = 'public'
  AND con.contype = 'c'
  AND rel.relname IN ('master_issues', 'reports', 'notifications', 'work_orders', 'followed_locations')
ORDER BY rel.relname, con.conname;

-- 5. Check required stored functions / atomic RPCs
SELECT p.proname AS function_name, pg_get_function_arguments(p.oid) AS args
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'get_my_role',
      'is_official',
      'find_nearby_master_issues',
      'find_nearby_eligible_citizens',
      'submit_community_verification_vote',
      'promote_master_issue_if_confirmed',
      'assign_team_leader_verification_atomic',
      'assign_field_engineer_info_atomic',
      'release_staff_assignment_capacity_atomic'
  )
ORDER BY p.proname;

-- 6. Check row counts on existing tables (confirming live production records)
SELECT
    (SELECT COUNT(*) FROM public.profiles) AS profiles_count,
    (SELECT COUNT(*) FROM public.departments) AS departments_count,
    (SELECT COUNT(*) FROM public.jurisdictions) AS jurisdictions_count,
    (SELECT COUNT(*) FROM public.maintenance_teams) AS maintenance_teams_count,
    (SELECT COUNT(*) FROM public.master_issues) AS master_issues_count,
    (SELECT COUNT(*) FROM public.reports) AS reports_count,
    (SELECT COUNT(*) FROM public.notifications) AS notifications_count;
