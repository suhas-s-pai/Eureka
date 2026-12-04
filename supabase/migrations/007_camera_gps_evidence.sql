-- ============================================================================
-- KudlaNirmaan: Migration 007 - Live Camera & GPS Metadata + Reference Grants
-- ============================================================================

-- 1. Store GPS accuracy, capture timestamp, and permission status on reports
ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS location_permission_status TEXT DEFAULT 'granted',
    ADD COLUMN IF NOT EXISTS evidence_capture_method TEXT DEFAULT 'live_camera';

ALTER TABLE public.master_issues
    ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION;

-- 2. Ensure anon & authenticated can read non-PII public reference & issue map tables
GRANT SELECT ON TABLE
    public.issue_categories,
    public.departments,
    public.jurisdictions,
    public.master_issues,
    public.report_media
TO anon, authenticated;

-- 3. Ensure service_role has full access to all tables & sequences
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;
