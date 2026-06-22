-- ============================================================
-- Retire the browser-Realtime JWT RLS path (PR5 cleanup).
-- ============================================================
-- 20260620120000_alignment_ready_jwt_rls.sql added a JWT-claims SELECT policy +
-- SECURITY DEFINER owner check so a browser authorized with a minted Supabase JWT
-- (the deleted src/lib/realtime-token.ts → /api/realtime/token) could receive
-- streaming alignment_ready rows over Supabase Realtime.
--
-- That client path is gone: the same-origin MARKER STREAM (/api/snippets/[id]/clip/
-- markers, cookie-authed, owner-checked server-side via pg.ts) replaced Realtime, so
-- no browser mints a JWT or opens the Realtime socket anymore. Drop the now-unused
-- policy + function.
--
-- Backward-compatible CONTRACT step: the ORIGINAL GUC-keyed owner-select policy (the
-- SERVICE path) is untouched, and service_role still bypasses RLS — the marker-stream
-- relay reads rows through that service path exactly as before. Idempotent.

drop policy if exists "alignment_ready_owner_select_jwt" on alignment_ready;
drop function if exists public.alignment_ready_is_owner(uuid, text);
