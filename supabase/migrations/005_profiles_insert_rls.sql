-- ============================================================================
-- KudlaNirmaan: Migration 005 - Secure Profile Self-Insert RLS Policy
-- Allows authenticated users to insert ONLY their own citizen profile
-- (never admin/government/worker roles).
-- ============================================================================

DROP POLICY IF EXISTS "Users can insert own citizen profile" ON public.profiles;
CREATE POLICY "Users can insert own citizen profile" ON public.profiles
    FOR INSERT
    WITH CHECK (
        auth.uid() = id
        AND role = 'citizen'
        AND account_status = 'active'
    );
