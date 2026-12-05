-- ============================================================================
-- Kudla Nirmaan: Migration 013 - FCM Device Tokens & Push Delivery Tracking
-- ============================================================================
-- Safe, idempotent migration. Preserves existing notifications history & RLS.

-- 1. DEVICE TOKENS (Multiple devices per user, unique FCM tokens, lifecycle status)
CREATE TABLE IF NOT EXISTS public.device_tokens (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    fcm_token TEXT NOT NULL UNIQUE,
    platform TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'web', 'ios')),
    app_package_id TEXT DEFAULT 'kudla.eureka.com',
    device_id TEXT,
    device_name TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    deactivated_reason TEXT,
    deactivated_at TIMESTAMPTZ,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_user_active
    ON public.device_tokens (user_id, is_active, last_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_device_tokens_device_id
    ON public.device_tokens (user_id, device_id)
    WHERE device_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_device_tokens_updated_at ON public.device_tokens;
CREATE TRIGGER trg_device_tokens_updated_at
    BEFORE UPDATE ON public.device_tokens
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users select own device tokens" ON public.device_tokens;
CREATE POLICY "Users select own device tokens" ON public.device_tokens
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users insert own device tokens" ON public.device_tokens;
CREATE POLICY "Users insert own device tokens" ON public.device_tokens
    FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own device tokens" ON public.device_tokens;
CREATE POLICY "Users update own device tokens" ON public.device_tokens
    FOR UPDATE USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own device tokens" ON public.device_tokens;
CREATE POLICY "Users delete own device tokens" ON public.device_tokens
    FOR DELETE USING (auth.uid() = user_id);

-- 2. FCM PUSH DELIVERY TRACKING (Deduplication & safe error audit without modifying notifications)
CREATE TABLE IF NOT EXISTS public.fcm_delivery_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    notification_id UUID REFERENCES public.notifications(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    device_token_id UUID REFERENCES public.device_tokens(id) ON DELETE SET NULL,
    fcm_token_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'skipped_unconfigured', 'invalid_token')),
    fcm_message_id TEXT,
    error_code TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fcm_delivery_logs_notification
    ON public.fcm_delivery_logs (notification_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_fcm_delivery_unique_sent
    ON public.fcm_delivery_logs (notification_id, fcm_token_hash)
    WHERE notification_id IS NOT NULL AND status = 'sent';

ALTER TABLE public.fcm_delivery_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own fcm delivery status" ON public.fcm_delivery_logs;
CREATE POLICY "Users view own fcm delivery status" ON public.fcm_delivery_logs
    FOR SELECT USING (
        auth.uid() = user_id
        OR public.get_my_role() = 'government_admin'
    );

-- 3. ENFORCE <= 1 KM MAX RADIUS ON FOLLOWED LOCATIONS & DEDUPE NEARBY ALERTS
UPDATE public.followed_locations
SET radius_meters = 1000
WHERE radius_meters IS NULL OR radius_meters > 1000 OR radius_meters <= 0;

ALTER TABLE public.followed_locations
    DROP CONSTRAINT IF EXISTS followed_locations_radius_max_1000_check;
ALTER TABLE public.followed_locations
    ADD CONSTRAINT followed_locations_radius_max_1000_check
    CHECK (radius_meters > 0 AND radius_meters <= 1000);

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_type_check CHECK (
        type IN (
            'info',
            'verification',
            'community_verification_request',
            'community_verified',
            'government_forwarded',
            'nearby_alert',
            'repair',
            'emergency',
            'reward'
        )
    );

CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unique_nearby_alert
    ON public.notifications (user_id, related_issue_id, type)
    WHERE type = 'nearby_alert' AND related_issue_id IS NOT NULL;

GRANT ALL ON TABLE public.device_tokens, public.fcm_delivery_logs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.device_tokens TO authenticated;
GRANT SELECT ON TABLE public.fcm_delivery_logs TO authenticated;
