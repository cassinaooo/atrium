---
name: project-direct-pg
description: Direct-Postgres data path (src/lib/pg.ts) replaces supabase-js/PostgREST for table access; Storage stays on supabase-js. PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 7580e7aa-67a8-42be-8fe0-3c09ed231622
---

**PR #121 (`feature/direct-pg`)** — table reads/writes no longer go through
supabase-js/PostgREST HTTP. They use **`src/lib/pg.ts`**: a module-level
(global-cached) `pg.Pool` on `DATABASE_URL`, exposing `query` / `queryOne` /
`execute` / `withTransaction` / `buildSet`. The five data modules build on it:
`db.ts`, `snippets-db.ts`, `shares-db.ts`, `push-db.ts`, `provision-user.ts`.
**Write new table access against `src/lib/pg.ts`, not `createServiceClient().from(...)`.**

- **Why:** PostgREST added an HTTP hop (~150–300ms/call in prod) on every query;
  list reads paid it twice (`getUserId()` then the query). Direct pg + a users
  `JOIN` collapses that to one same-region pooled query. Local loopback bench:
  `getItems` 14.5ms→1.5ms, single select 5.4ms→1.3ms (prod saving is larger).
- **Storage STAYS on supabase-js.** `audio-cache.ts` + `alignment.ts` use the
  Supabase **Storage** REST API (`db.storage.*`) — a SQL connection can't replace
  it, so they keep `createServiceClient()` from `src/lib/supabase.ts`. See [[reference_vertex_tts]].
- **`DATABASE_URL`:** prod = Supabase **Supavisor transaction pooler**
  (`*.pooler.supabase.com:6543`); local = the `DB_URL` from `/start-supabase`
  (see [[project-start-supabase-skill]]). Connects as the `postgres` owner role,
  which **bypasses RLS exactly like the old service-role key** (table owners skip
  RLS unless FORCE'd) — so prod behavior is unchanged.
- **Creds wiring:** Secret Manager → terraform → Vercel, gated by
  `var.enable_direct_pg` (mirrors `enable_push`): operator creates the SM secret
  `DATABASE_URL` + grants the CI SA secretAccessor, then sets
  `TF_VAR_enable_direct_pg=true`. `terraform validate` is the local check (no
  state access); real plan runs in CI (passed on the PR).

**Gotchas (cost real time):**
- node-`pg` parses `timestamptz`→**Date** by default; the app's interfaces are
  `created_at: string` (PostgREST JSON). `pg.ts` registers a global type parser
  (1184/1114) that re-emits ISO strings (`Z` form, not PostgREST's `+00:00` —
  same instant). Parity test compares `*_at` as instants.
- Transaction pooler ⇒ **no server-side prepared statements**; `pg` only uses
  them if you pass a query `name`, which we never do. Safe as written.
- **Parity test** `tests/integration/db/parity.test.ts` (`npm run test:db`) —
  real-DB, asserts pg path == PostgREST path for every in-scope query. Lives in
  `tests/integration/db/` so the no-services CI `checks` job skips it; it runs in
  the **`ui` job** (`DATABASE_URL=$DB_URL`). Self-skips without a DB.
- supabase-js (used only as the test's HTTP reference) eagerly builds a
  RealtimeClient needing a global `WebSocket`, absent under **Node 20** vitest →
  polyfill `globalThis.WebSocket` from **undici** (already a dep).
- A `vi.mock(factory)` can't read a top-level `const` (hoisting); use the repo
  convention — inline `vi.fn()` in the factory + `vi.mocked(importedName)`.
- **PREVIEW-BUILD prerender trap (the nasty one).** Authenticated per-user pages
  must be `export const dynamic = "force-dynamic"` or the Vercel **preview** build
  FAILS: preview sets `DISABLE_AUTH=true` at build time, whose stubbed `auth()`
  swallows the out-of-request `cookies()` throw → Next sees no dynamic signal →
  SSGs the pages → runs DB calls (pg) before `DATABASE_URL` exists →
  `Missing required environment variable: DATABASE_URL` during prerender. It does
  NOT reproduce in a normal `next build` (real auth reads cookies → dynamic), so
  CI/local builds were green while preview broke. Fixed on `(tabs)/layout.tsx`
  (covers all tabs) + `snippets/new/page.tsx` (renders server AppHeader →
  getUserProfile). Detail routes (`snippets/[id]`, `/edit`) are dynamic params →
  never prerendered → safe. **Repro locally:** `DISABLE_AUTH=true DATABASE_URL=""
  npm run build`. CI's "Build app" step now sets `DISABLE_AUTH=true` with NO
  DATABASE_URL to mirror preview and guard this.
- **CI UI job must export `DATABASE_URL`** to the prod server. The Playwright
  webServer runs `npm run start`, whose SSR (`(tabs)/layout.tsx` → getItems/…)
  reads DATABASE_URL via pg. CI has no `.env.local`, so without
  `export DATABASE_URL="$DB_URL"` in the "Run UI tests" step every data route
  500s and the webServer health check (GET /) times out at 120s — looks like a
  webServer-start failure, not a test failure. (Local UI runs work because
  `next start` auto-loads `.env.local`, which has DATABASE_URL.)

**PROD ROLLOUT (done — the exact sequence + traps).** Merging #121 alone left prod
BROKEN: hard cutover (no supabase-js fallback) means every data route needs
`DATABASE_URL`, and nothing was wired. Working order:
1. Create the SM secret `DATABASE_URL` (Supavisor **transaction pooler** string).
2. Grant the TF CI SA (`terraform@…`) `secretAccessor` on it (else the gated data
   source read fails the apply).
3. Flip `TF_VAR_enable_direct_pg: "true"` in `.github/workflows/terraform.yml` (it
   was NOT auto-set — defaults false; same pattern as `enable_push`). Landed via #124.
4. Terraform apply creates the `DATABASE_URL` Vercel env var (prod + preview).
5. **REDEPLOY** — env-var changes only apply to NEW deployments; the in-flight
   merge deploy raced terraform and missed it, and a `.github/`-only change is
   filtered out of release.yml's deploy (deploy skipped). So a manual redeploy is
   required after the env var lands. (`vercel deploy --prod`/`redeploy` are
   permission-DENIED for the agent → operator runs it or the dashboard Redeploy.)
- **GOTCHA: present-but-INVALID DATABASE_URL (cost a prod cycle).** A malformed
  value (placeholder `[YOUR-PASSWORD]`, quotes, un-URL-encoded password, newline)
  is non-null so it passes wiring, then node-`pg` throws `TypeError: Invalid URL`
  (`ERR_INVALID_URL`, `base: 'postgres://base'`) on EVERY pg call → all data routes
  500 (and odd symptoms like `/snippets/[id]` TypeError + `/api/push/subscribe`
  500). Same class as the VAPID `<PUBLIC_KEY>` incident. Fix = correct the secret
  value (new version) → terraform re-apply (reads `latest`) → redeploy. Validate
  first: `node -e "new URL(v,'postgres://base')"` or `psql "$DATABASE_URL" -c 'select 1'`.
- release.yml's verify/rollback can't catch this: it gates on the CI suite (local
  stack), NOT a prod smoke test, so a runtime-only prod break (missing/invalid
  DATABASE_URL) deploys green and is NOT auto-rolled-back.

Relates to [[project-sharing]], [[project-ci-cd-pipeline]], [[project-supabase-grants-regression]].
