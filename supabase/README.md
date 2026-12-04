# Kudla360 — Supabase Database & Storage Setup

## 1. Prerequisites
- A Supabase Cloud project (PostgreSQL 15+ with PostGIS enabled).

## 2. Setup Steps
1. Open the **SQL Editor** in your Supabase Dashboard.
2. Enable extensions if not already active (`uuid-ossp`, `postgis` — included in `001_initial_schema.sql`).
3. Run `migrations/001_initial_schema.sql`.
4. Run `migrations/002_rls_and_storage.sql` (sets up RLS policies, PostGIS `find_nearby_master_issues` RPC, and the `kudla360-evidence` storage bucket).
5. (Optional for demo) Run `seed.sql` to populate Mangalore departments, wards/PVS jurisdictions, 13 categories, initial configurable scoring weights (`DEMO-WEIGHTS-v1.0`), teams, budgets, and clearly-labelled `[DEMO]` master issues.

## 3. Authentication & Official Role Provisioning
- Citizens can self-register via Supabase Auth; the `on_auth_user_created` trigger **always** assigns `role = 'citizen'`.
- Government/official accounts (`traffic_police`, `government_admin`, `department_officer`, `field_inspector`, `engineer`, `maintenance_supervisor`, `contractor`, `auditor`) cannot be self-assigned.
- Provision official accounts via the **Government Admin → User Management** portal or via `server/scripts/seedDemoUsers.js` in development.
