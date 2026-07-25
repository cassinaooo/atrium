---
name: project-playwright-parallel
description: Parallel Playwright UI suite — per-worker DB-user isolation + prod-build test server (the two levers that unpinned workers:1)
metadata: 
  node_type: memory
  type: project
  originSessionId: c2934242-b014-4226-a7ae-8eca750bc8e2
---

The UI suite runs in parallel (`workers: 4` in CI, ~1.8–2 min vs ~6 min single-worker).
Two independent changes were needed (PR #78):

**1. Per-worker DB isolation.** Specs used to `DELETE WHERE user_id=test-user` + assert on
global state → mutually exclusive on one shared user. Now each Playwright worker gets its
OWN seeded user:
- `supabase/seed.sql` seeds `test-user-w0..w15`.
- `src/auth.ts` DISABLE_AUTH stub reads a **`test-worker` cookie** and resolves the app to
  `test-user-w<N>` server-side (cookies() in the stub; falls back to `test-user`). Guarded by
  DISABLE_AUTH → never affects deployed envs.
- `tests/integration/ui/_fixtures.ts` is the shared seam: `context` fixture sets the cookie
  keyed on **`parallelIndex`** (NOT `workerIndex` — workerIndex grows unboundedly across
  worker restarts → `test-user-w17 not found`; parallelIndex is bounded to [0,workers)). The
  `uid` fixture = this worker's users.id with a clean slate (wipe shares/snippets/drafts/items)
  before AND after each test. Exports `supaGet/supaInsert/supaDelete/supaPatch`.
- Convert a spec: import `test`/`expect`/`supa*` from `./_fixtures`, take the `uid` fixture,
  seed with `user_id: uid`, DROP `mode:"serial"` + all delete-all + local supa-helper defs.
  Keep count/empty-state/order assertions — valid again under isolation. A hook that needs the
  clean slate but not the id still requests `{ uid }` (the wipe only runs if `uid` is requested).
  Read-only specs (no seeding) left importing `@playwright/test` as-is.

**2. Production-build test server in CI.** THE throughput lever (refines the old "parallelism
is the lever" note): `next dev` compiles each route on first hit (multi-second) → throttles
parallel workers + cold-compile timeouts (toHaveURL/waitForResponse/toBeVisible). `ci.yml`
adds a **Build app (production)** step then the Playwright `webServer` runs `npm run start`
(no on-demand compile → scales across workers). `playwright.config.ts`: `command` and
`reuseExistingServer` branch on `process.env.CI`; **local stays `next dev`** for fast
single-test iteration. Build step must export the env.ts-required vars (NEXT_PUBLIC_SUPABASE_*
inlined at build, SUPABASE_SECRET_KEY checked at import).

**Gotchas:**
- `/dev/crash` (error-boundary test) `notFound()`s in production. Added a `DISABLE_AUTH` gate
  + `export const dynamic = "force-dynamic"` so it runs against a prod build (force-dynamic is
  essential — otherwise it prerenders a static 404 at build time when DISABLE_AUTH is unset).
- A local isolated stack ([[project-start-supabase-skill]]) can lag new migrations (it bit
  `favicon_url`); CI's fresh `supabase start` applies all. Apply by hand via
  `docker exec <supabase_db_*> psql -U postgres -d postgres < migration.sql` + `NOTIFY pgrst,'reload schema'`.

**Performance characteristics (measured, 2-CPU VM, prod-build server):** the suite is
**CPU-bound, not I/O-bound** — a single worker already pins a core (~81% unpinned, ~92%
pinned to cpu0), and adding workers does NOT cut wall-time (flat-to-worse: pinned cpu0
W1→W4 = 105→124s). So there's ~no single-core parallelism to reclaim, and **best workers
≈ physical cores** (W2 was the floor on 2 cores; the server's bursty per-request CPU
leaves just enough gap for ~1 worker/core). CI `workers:4` ⇒ matches its 4 cores. Per-test
duration is uniform (~2–4s each, slowest 4.6s) — no long-pole to optimize; the cost is
intrinsic page-load CPU (SSR + Chromium render). The only reclaimable overhead was the
fixture: `wipeUser` now fires its 5 DELETEs in **parallel** (they FK only to `users`, not
each other) and the post-wipe was dropped (pre-wipe is the clean-slate guarantee) — ~10%
off wall-time. To go faster from here: fewer cores-worth of work per test or more cores,
NOT more workers. Re-benchmark with the **`/perf-profile`** skill (`.claude/skills/perf-profile/`, PR #81)
— modes `suite` (worker sweep / CPU-bound check / slowest), `bundle` (client JS by
package via source maps, ANALYZE_SM-gated in next.config), `page-load` (server SSR vs
client CPU per route). It replaced the loose `scripts/*.sh` one-offs. (Per-core %busy
comes from /proc/stat deltas; no sysstat on the VM. GOTCHA running it on this VM: don't
launch builds via `run_in_background` repeatedly — killed tasks orphan the `next build`
child, and orphans pile up and starve new builds; run builds foreground.)

**Local worker count is cores-aware (PR #83).** `playwright.config.ts`: local
`workers = floor(os.cpus().length / 1.6)` (each test is CPU-bound at ~1.6 cores →
full utilization without oversubscribing; 2-core VM→1, 8-core→5). CI still pins 4.
The suite is parallel-safe, so on a real multi-core dev machine this is the main
local-speed lever — this 2-CPU VM structurally hides it (caps at ~1 effective worker,
which is why parallelism/SSR/bundle changes all looked flat *here*).

**DEAD ENDS (measured, do NOT re-try):** (1) **SSR the lists** (was `feat/ssr-lists`,
PR #82 — CLOSED/dropped): worked (content in SSR HTML, no client refetch) but is
route/first-load-specific and gave ZERO suite-time change — it shifts the fetch
client→server, doesn't touch hydration. (2) **Deferring the always-mounted audio
engine** (`PlayerProvider`) to first-play: prototyped + measured baseline vs deferred =
identical (1129 vs 1130ms avg, 83 vs 84% CPU). The engine's mount work is negligible;
per-test CPU is the WHOLE react-dom hydration of the tree, not any single provider — so
there is NO single-provider deferral that generalizes. To cut hydration you'd need
broadly fewer/lighter client components (diffuse, not worth it for test speed).

**Lists are client-rendered → SSR them (DROPPED, see DEAD ENDS above; kept here as the
analysis that led there).** page-load profiling
found the home/snippets/archive lists ship a **skeleton** in SSR HTML then the client
re-fetches `/api/items` (or `/api/snippets`) after hydration and renders — so first paint
waits hydrate→fetch→render (~1.2s on home). NOT a double *server* query (the page didn't
SSR-fetch); it's a client round-trip for content the server could have rendered. Fix
pattern: the route's Server Component (`page.tsx`) `await getItems(session.user.id)` and
passes `initialItems` to the provider, which seeds state + **skips the mount fetch** (via a
`useRef`); view-switches/mutations still fetch. Done for **Links/home** (#82, verified:
item-card in raw HTML, `/api/items` not called on first paint). PENDING: snippets
(`SnippetsContext` + `snippets/page.tsx`) and archive (same pattern). When converting,
update the `nav-loading` skeleton test — it now asserts NO skeleton/refetch on first paint.

**CI ui-job step budget (measured):** Start Supabase ~74s (biggest, ~not cacheable —
Postgres runtime init), Build app ~59s COLD, Run UI tests ~45s, Install Playwright ~18s,
npm ci ~17s. The cold build was longer than the tests → added `.next/cache` via
actions/cache (keyed deps+source, deps-only restore-keys fallback) so builds go
incremental; first run on a branch populates, PRs restore from main's cache (steady-state
win lands after the first post-merge main build). `.next/cache` affects build speed only
(`next start` reads build output, not the cache). NOTE: `.next/cache` is a ~2× LOCAL
build win but ~CI-NEUTRAL — on CI the compile (cached 19→11s) is only ~⅓ of the build;
the rest (minify, "collecting page data", static gen, output) isn't cacheable and CI is
fast. The build is near its ~40s prod floor; the job's real long pole is Start Supabase
(~76s). REJECTED (measured net-negative on CI, do NOT re-try): skipping minify via
`TEST_BUILD=1` — bigger unminified bundles (1.9M→4.8M) slow the client-CPU-bound suite
~+6s, AND the source-hash cache key collides (restores the minified cache, recompiles
cold, never re-saves since the key exists); best case ~4s net for real downsides.

**Where per-test time actually goes (CPU profile follow-up):** server work is a SMALL slice.
Measured (uncontended, prod build): page SSR (TTFB) is 25–65ms/route, DB ~54ms/query (3.8s
across the whole suite), API handlers ~60ms each — EXCEPT real TTS synthesis
(`/api/snippets/:id/tts` ~3.9s each, external Vertex I/O; only ~2 calls/suite). The bulk of
the ~1.1s/test (uncontended) is CLIENT-side: Chromium document load + JS bundle parse +
React hydration of the heavy provider tree (PlayerProvider/ShareProvider/audio engine/
Analytics/WebVitals) on every navigation, plus Playwright actionability waits. GOTCHA: prod
`next start` does NOT log per-request page renders (only dev does), so SSR must be measured
via curl TTFB (`scripts/ssr-probe.sh`) or inferred; app JSON logs (db.*/api.response) cover
DB+API (`scripts/where-time-goes.sh`). So "go faster" = trim client work/navigations or add
cores, not more workers (suite is CPU-bound, see above).

Related: [[project-ci-cd-pipeline]], [[feedback-shared-supabase]], [[feedback-test-quality]].
