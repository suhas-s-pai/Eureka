# Kudla360 Database Design

The relational schema in `supabase/migrations/001_initial_schema.sql` and `002_rls_and_storage.sql` defines 27+ tables with UUID primary keys, foreign key constraints, PostGIS `GEOGRAPHY(Point, 4326)` columns, GIST spatial indexes, and Row Level Security (RLS).

## Core Table Groups
- **Identity & Access:** `profiles`, `departments`, `jurisdictions`
- **Civic Reporting & Consolidation:** `issue_categories`, `infrastructure_assets`, `master_issues`, `reports`, `report_media`, `issue_reports`, `evidence_analysis`, `community_validations`
- **Intelligence & Inspections:** `scoring_configurations`, `scoring_criteria`, `risk_assessments`, `inspections`
- **Maintenance & Resources:** `maintenance_teams`, `team_skills`, `equipment`, `budgets`, `work_orders`, `work_order_assignments`, `work_progress`, `repair_verifications`
- **Engagement & Transparency:** `notifications`, `followed_locations`, `reward_transactions`, `audit_logs`
