-- ============================================================
-- alignment_ready: RLS path for the BROWSER's Realtime connection (revive streaming).
-- ============================================================
-- The Phase-1/2 owner-select policy keys on the `app.google_id` GUC, which only the
-- SERVICE client sets. The browser's Realtime (postgres_changes) connection never
-- sets it, so its subscription matched NO rows — the streaming per-sentence deltas
-- never reached the client and it fell back to the bounded poll (the documented
-- "realtime under NextAuth doesn't deliver"). This adds an OR'd SELECT policy that
-- reads `google_id` from the JWT claims, so a browser connection authorized with a
-- minted Supabase JWT (src/lib/realtime-token.ts — carries `google_id` + the
-- authenticated role) passes RLS and receives the incremental alignment_ready rows.
--
-- Ownership is checked through a SECURITY DEFINER function: a normal subquery into
-- snippets/users would itself be evaluated under the authenticated role and blocked by
-- THOSE tables' own RLS (snippets_manage_own / users_read_own key on the service
-- GUC), so it would always return nothing. The definer function runs as its owner and
-- bypasses that, scoped strictly to "does this google_id own this snippet".
--
-- Additive + backward compatible (expand/contract): the original GUC policy stays for
-- the service path; service_role still bypasses RLS. SELECT-only, same owner scope.

create or replace function public.alignment_ready_is_owner(p_snippet_id uuid, p_google_id text)
  returns boolean
  language sql
  security definer
  stable
  set search_path = public
as $$
  select p_google_id is not null and exists (
    select 1
    from snippets s
    join users u on u.id = s.user_id
    where s.id = p_snippet_id and u.google_id = p_google_id
  );
$$;

-- Read-only ownership check; safe to expose to the API roles the browser uses.
grant execute on function public.alignment_ready_is_owner(uuid, text) to anon, authenticated;

create policy "alignment_ready_owner_select_jwt"
  on alignment_ready for select
  using (
    public.alignment_ready_is_owner(
      snippet_id,
      nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'google_id'
    )
  );
