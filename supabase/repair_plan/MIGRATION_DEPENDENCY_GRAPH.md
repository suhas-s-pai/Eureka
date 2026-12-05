# Kudla Nirmaan — Migration Audit & Dependency Graph

Audited against live Supabase OpenAPI/PostgREST schema (`rfvdlvzfljnkykgbdwsr.supabase.co`) and all 16 SQL files in `supabase/migrations/`.

## 1. Live Database Status (Observed Directly)

| Migration File | Status on Live DB | Notes & Observed Evidence |
|---|---|---|
| `001_initial_schema.sql` | **Applied** | All 27 base tables exist (`profiles`, `departments`, `jurisdictions`, `maintenance_teams`, `master_issues`, `reports`, `notifications`, `work_orders`, etc.). |
| `002_rls_and_storage.sql` | **Applied** | `get_my_role`, `is_official`, and `find_nearby_master_issues` RPCs exist. |
| `003_kudlanirmaan_workflows.sql` | **Missing** | `team_members` (`PGRST205`), `field_verification_requests` (`PGRST205`), `reward_configurations`, `notifications.metadata` (`PGRST204`), `profiles.block_reason` missing. |
| `004_google_auth_and_repair_teams.sql` | **Missing** | `repair_team_applications` missing; `maintenance_teams.leader_id`, `is_suspended` missing. |
| `005_departments_jurisdictions_module.sql` | **Missing** | `highway_corridors`, `routing_decisions`, extended `departments` & `jurisdictions` columns missing. *(Duplicate `005_` prefix with `005_profiles_insert_rls.sql`.)* |
| `005_profiles_insert_rls.sql` | **Applied / Compatible** | Citizen profile self-insert RLS (subsumed by `006`). *(Duplicate `005_` prefix.)* |
| `006_profiles_grants_and_rls.sql` | **Applied / Idempotent** | Safe to keep / re-apply. |
| `007_camera_gps_evidence.sql` | **Applied** | `reports.gps_accuracy_meters`, `location_captured_at`, `evidence_capture_method`, `master_issues.gps_accuracy_meters` exist. |
| `008_field_engineer_applications.sql` | **Applied** | `field_engineer_applications` exists (`FEA-1001`). |
| `009_field_engineer_inspection_workflow.sql` | **Missing** | **Depends on `003`** (`field_verification_requests`). |
| `010_community_verification.sql` | **Applied** | `citizen_locations`, `community_verification_requests`, `community_verification_votes`, `find_nearby_eligible_citizens`, `submit_community_verification_vote` exist. *(Duplicate `010_` prefix.)* |
| `010_pothole_assignment_workflows.sql` | **Missing (CONFLICT FIXED)** | **Depends on `001`, `003`, `004`**. Previously dropped `'community_verification'` & `'community_verified'` from `master_issues` CHECK constraints — now fixed to merge all constraints cleanly. |
| `011_budget_expenditure_ledger.sql` | **Missing** | `maintenance_expenditures` missing. **Depends on `001`** (`budgets`, `work_orders`). |
| `012_atomic_confirmation_promotion.sql` | **Missing** | `promote_master_issue_if_confirmed` RPC missing in PostgREST. **Depends on `010_community_verification.sql`**. |
| `013_fcm_device_tokens.sql` | **Missing** | `device_tokens` & `fcm_delivery_logs` missing. **Depends on `001`, `010_community_verification.sql`**. |
| `014_intelligent_staff_assignment.sql` | **Missing** | **Depends on `003`, `004`, `009`, `010_pothole_assignment_workflows.sql`**. Extended with transactional `assign_team_leader_verification_atomic`, `assign_field_engineer_info_atomic`, and `release_staff_assignment_capacity_atomic`. |

---

## 2. Dependency Graph

```
001_initial_schema.sql (Applied)
 └── 002_rls_and_storage.sql (Applied)
      ├── 006_profiles_grants_and_rls.sql (Applied)
      ├── 007_camera_gps_evidence.sql (Applied)
      ├── 008_field_engineer_applications.sql (Applied)
      ├── 010_community_verification.sql (Applied)
      │    └── 012_atomic_confirmation_promotion.sql (MISSING -> safe to apply now)
      │
      ├── [STEP 1] 003_kudlanirmaan_workflows.sql (MISSING: creates team_members, field_verification_requests, profiles.block_reason, notifications.metadata)
      │    ├── [STEP 2] 004_google_auth_and_repair_teams.sql (MISSING: repair_team_applications, maintenance_teams.leader_id/is_suspended)
      │    ├── [STEP 4] 009_field_engineer_inspection_workflow.sql (MISSING: extends 003 field_verification_requests & inspections)
      │    └── [STEP 5] 010_pothole_assignment_workflows.sql (MISSING: depends on 003 + 004; preserves 010_community_verification constraints!)
      │         └── [STEP 9] 014_intelligent_staff_assignment.sql (MISSING: atomic Workflow A & B assignment RPCs + capacity tracking)
      │
      ├── [STEP 3] 005_departments_jurisdictions_module.sql (MISSING)
      ├── [STEP 6] 011_budget_expenditure_ledger.sql (MISSING)
      └── [STEP 8] 013_fcm_device_tokens.sql (MISSING: device_tokens, fcm_delivery_logs, <=1000m cap)
```

---

## 3. Why Naively Running All Migrations `001`–`014` Is Unsafe
1. `001_initial_schema.sql` contains non-`OR REPLACE` / non-`IF NOT EXISTS` triggers (e.g., `CREATE TRIGGER trg_master_issues_geog`, `CREATE POLICY ...`), which error or risk conflicts if rerun blindly.
2. Duplicate prefixes exist (`005_*` and `010_*`). Running `010_pothole_assignment_workflows.sql` before updating its `master_issues` CHECK constraints would reject existing rows in `'community_verification'`.
3. `009` and `014` depend directly on `003` (`team_members`, `field_verification_requests`) and `004` (`maintenance_teams.leader_id`), so running `009`/`014` out of order fails immediately.

Use **`supabase/repair_plan/COMPLETE_SAFE_REPAIR.sql`** in Supabase SQL Editor: it executes Steps 1–9 in exact dependency order with `IF NOT EXISTS` / `DROP POLICY IF EXISTS` / `DROP TRIGGER IF EXISTS`, preserves 100% of existing rows, refreshes PostgREST (`NOTIFY pgrst, 'reload schema'`), and adds transactional capacity reservation & release RPCs.
