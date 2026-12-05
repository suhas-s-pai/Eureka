-- ============================================================================
-- Kudla Nirmaan: Migration 015 - Multi-Location Frequent Places & Proximity Alerts
-- Extends existing public.followed_locations & public.notifications without
-- dropping or overwriting existing user data. Enforces strict <= 1,000 m cap,
-- owner-only RLS, PostGIS proximity matching, and per-event deduplication.
-- ============================================================================

-- 1. Extend public.followed_locations cleanly
ALTER TABLE public.followed_locations
    ADD COLUMN IF NOT EXISTS address TEXT,
    ADD COLUMN IF NOT EXISTS location_geog GEOGRAPHY(POINT, 4326),
    ADD COLUMN IF NOT EXISTS notify_new_issues BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS notify_repairs BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Ensure any invalid or oversized radius values are safely clamped to <= 1,000 m
UPDATE public.followed_locations
SET radius_meters = 1000
WHERE radius_meters IS NULL OR radius_meters <= 0 OR radius_meters > 1000;

ALTER TABLE public.followed_locations
    DROP CONSTRAINT IF EXISTS followed_locations_radius_max_1000_check;
ALTER TABLE public.followed_locations
    ADD CONSTRAINT followed_locations_radius_max_1000_check
    CHECK (radius_meters > 0 AND radius_meters <= 1000);

-- Backfill PostGIS geography column for existing saved rows
UPDATE public.followed_locations
SET location_geog = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
WHERE location_geog IS NULL
  AND latitude IS NOT NULL
  AND longitude IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_followed_locations_geog
    ON public.followed_locations USING GIST (location_geog);

CREATE INDEX IF NOT EXISTS idx_followed_locations_user
    ON public.followed_locations (user_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_followed_locations_geog ON public.followed_locations;
CREATE TRIGGER trg_followed_locations_geog
    BEFORE INSERT OR UPDATE OF latitude, longitude ON public.followed_locations
    FOR EACH ROW EXECUTE FUNCTION public.sync_geog_point();

DROP TRIGGER IF EXISTS trg_followed_locations_updated_at ON public.followed_locations;
CREATE TRIGGER trg_followed_locations_updated_at
    BEFORE UPDATE ON public.followed_locations
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Owner-only RLS policies on followed_locations (prevents reading or mutating another user's places)
ALTER TABLE public.followed_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Own followed locations" ON public.followed_locations;
DROP POLICY IF EXISTS "Users select own followed locations" ON public.followed_locations;
CREATE POLICY "Users select own followed locations" ON public.followed_locations
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own followed locations" ON public.followed_locations;
CREATE POLICY "Users insert own followed locations" ON public.followed_locations
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id AND radius_meters > 0 AND radius_meters <= 1000);

DROP POLICY IF EXISTS "Users update own followed locations" ON public.followed_locations;
CREATE POLICY "Users update own followed locations" ON public.followed_locations
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id AND radius_meters > 0 AND radius_meters <= 1000);

DROP POLICY IF EXISTS "Users delete own followed locations" ON public.followed_locations;
CREATE POLICY "Users delete own followed locations" ON public.followed_locations
    FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);

GRANT ALL ON TABLE public.followed_locations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.followed_locations TO authenticated;

-- 2. Extend public.notifications with event_key for multi-location per-event deduplication
ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS event_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_user_issue_event
    ON public.notifications (user_id, related_issue_id, event_key)
    WHERE related_issue_id IS NOT NULL AND event_key IS NOT NULL;

-- 3. PostGIS Proximity Search RPC for Frequent Locations (backend-only SECURITY DEFINER)
CREATE OR REPLACE FUNCTION public.find_followed_locations_within_radius(
    p_latitude DOUBLE PRECISION,
    p_longitude DOUBLE PRECISION,
    p_event_kind TEXT DEFAULT 'new_issue',
    p_exclude_user_id UUID DEFAULT NULL
)
RETURNS TABLE (
    id UUID,
    user_id UUID,
    label TEXT,
    locality TEXT,
    ward TEXT,
    address TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    radius_meters INTEGER,
    notify_new_issues BOOLEAN,
    notify_repairs BOOLEAN,
    distance_meters DOUBLE PRECISION,
    notification_prefs JSONB
) AS $$
DECLARE
    v_point GEOGRAPHY;
BEGIN
    IF p_latitude IS NULL OR p_longitude IS NULL THEN
        RETURN;
    END IF;

    v_point := ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography;

    RETURN QUERY
    SELECT
        fl.id,
        fl.user_id,
        fl.label,
        fl.locality,
        fl.ward,
        fl.address,
        fl.latitude,
        fl.longitude,
        LEAST(GREATEST(COALESCE(fl.radius_meters, 1000), 1), 1000)::INTEGER AS radius_meters,
        COALESCE(fl.notify_new_issues, TRUE) AS notify_new_issues,
        COALESCE(fl.notify_repairs, TRUE) AS notify_repairs,
        ST_Distance(
            COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
            v_point
        ) AS distance_meters,
        p.notification_prefs
    FROM public.followed_locations fl
    JOIN public.profiles p ON p.id = fl.user_id
    WHERE p.account_status = 'active'
      AND (p_exclude_user_id IS NULL OR fl.user_id <> p_exclude_user_id)
      AND (
          (p_event_kind = 'new_issue' AND COALESCE(fl.notify_new_issues, TRUE) = TRUE)
          OR (p_event_kind = 'repair_update' AND COALESCE(fl.notify_repairs, TRUE) = TRUE)
      )
      AND ST_DWithin(
          COALESCE(fl.location_geog, ST_SetSRID(ST_MakePoint(fl.longitude, fl.latitude), 4326)::geography),
          v_point,
          LEAST(GREATEST(COALESCE(fl.radius_meters, 1000), 1), 1000)
      )
    ORDER BY fl.user_id, distance_meters ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

REVOKE ALL ON FUNCTION public.find_followed_locations_within_radius(DOUBLE PRECISION, DOUBLE PRECISION, TEXT, UUID)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_followed_locations_within_radius(DOUBLE PRECISION, DOUBLE PRECISION, TEXT, UUID)
    TO service_role;
