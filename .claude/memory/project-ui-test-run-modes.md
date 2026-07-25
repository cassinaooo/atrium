---
name: project-ui-test-run-modes
description: Playwright UI suite has two run modes — dev (iteration) vs prod-build (full-suite verification, PROD=1 / npm run test:ui:full). Use prod mode for "is it green before push".
metadata:
  node_type: memory
  type: project
---

`playwright.config.ts` keys its run mode on the **build the app is served from**,
not on local-vs-CI (PR #86):

- **dev mode** (default local): `next dev`, `floor(cores/1.6)` workers. Fast
  startup + HMR for iterating on one spec. Trade-off: cold-compile timeout
  flakiness under parallelism (each `next dev` route compiles on first hit).
- **prod mode** (`PROD=1`, and always CI): production build via `npm run start`,
  **1 worker/core**, `reuseExistingServer: false`. Deterministic (no cold-compile
  races) and tests the optimized artifact. CI unchanged — workers still pinned 4.

**Run the full suite with `npm run test:ui:full`** (= `next build` → `PROD=1
playwright test`) — not `npm run test:ui` — when you want a real "is it green
before I push" check. A local *full* run is verification, not iteration.

**Why it matters (measured, 4-core box, 71 UI tests):** dev mode = 3:52, flaky
(~5 cold-compile failures); prod mode = build 1:04 + suite **0:37**, **0 failures**.
→ suite-only ~6× faster, end-to-end ~2.3× faster, AND green. The 1.6 divisor only
exists because dev tests carry a per-route compile cost (~1.6 cores/test); on a
prod build per-test load drops to ~1 core, so workers = cores.

**GOTCHA — BASE_URL runs skip the webServer env injection.** Running the suite
against a hand-started server (`export BASE_URL=…`, e.g. to reuse an already-built
`npm run start` on your worker port) bypasses `playwright.config.ts`'s `webServer`
block, so the throwaway `VAPID_*` keys it injects — and CI's `AUTH_SECRET` /
`MCP_AUTH_SECRET` (ci.yml ui-job env, NOT in .env.\*) — are missing. Exactly two
specs then fail with unrelated-looking errors: `mcp-connector.spec.ts` (OAuth
discovery 500s without MCP_AUTH_SECRET) and `notifications.spec.ts` (no VAPID key
served). Export all of them before `npm run start` for a faithful BASE_URL full run;
2 skipped = login.spec under DISABLE_AUTH, normal.

Relates to [[project-ui-tests-need-env-test]], [[feedback-shared-supabase]].
