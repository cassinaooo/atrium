---
name: perf-profile
description: This skill should be used when the user asks to "profile the test suite", "find the optimal worker count", "check if we're CPU- or I/O-bound", "see what's in the JS bundle / what's bloating it", "find the slowest tests", "measure page-load / where the time goes", or otherwise wants to measure and maintain the app's performance (CI suite speed, client bundle size, page-load attribution). Three modes — suite, bundle, page-load.
argument-hint: [suite|bundle|page-load]
allowed-tools: [Bash]
---

# perf-profile

Reusable performance instrumentation for this app. All measurements run against a
**production build** + `npm run start` (never `next dev`, whose on-demand route compile
pollutes timings), with auth stubbed (`DISABLE_AUTH=true`) and telemetry off
(`NEXT_PUBLIC_SENTRY_DISABLED=1`) — i.e. the same shape CI runs. Prereqs: a running test
Supabase stack (`/start-supabase`) and `.env.test` populated.

## When to use

- Keeping the **CI Playwright suite** fast: find the worker-count knee, confirm whether
  the suite is CPU- or I/O-bound, spot a slow test that regressed.
- Keeping the **client bundle** lean: see which packages dominate the JS (catch a heavy
  dep that crept in, or one that should be lazy-loaded / code-split).
- Understanding **page-load**: how much is server SSR vs client hydration, and whether a
  page double-fetches (SSRs data, then re-fetches it client-side).

## Modes

### `suite` — Playwright suite timing
```bash
.claude/skills/perf-profile/scripts/suite.sh sweep 1 2 4 8   # wall-clock per worker count
.claude/skills/perf-profile/scripts/suite.sh cpu             # per-core %busy during a run
.claude/skills/perf-profile/scripts/suite.sh slowest         # 15 slowest tests
```
- **sweep**: wall-clock at each worker count. The knee = where it stops dropping; on this
  hardware best ≈ #cores (the suite is CPU-bound — adding workers past that regresses).
- **cpu**: per-core utilization from `/proc/stat` deltas. Cores near ~100% even at low
  workers ⇒ CPU-bound. For single-core headroom, pin server+tests with `taskset -c 0`.
- **slowest**: per-test durations (uniform ~2–4s here — page loads, not one hot test).

### `bundle` — client JS by package
```bash
.claude/skills/perf-profile/scripts/bundle.sh
```
Builds with client source maps (`ANALYZE_SM=1`, which `next.config.ts` reads — no file
mutation) and attributes every source module to its npm package. Use it to find what to
lazy-load or split. (History: Sentry was ~the biggest third-party until it was made lazy +
tree-shaken.) The source-map build is heavier (~2-4 min) and needs headroom; it does a
clean `rm -rf .next` first.

### `page-load` — server vs client time per route
```bash
.claude/skills/perf-profile/scripts/page-load.sh
```
Per route: server TTFB vs client main-thread CPU (CDP `Performance.getMetrics`) vs JS
payload, which `/api/*` the client re-fetches after SSR, and whether the list is SSR'd or
client-rendered. Tiny TTFB + big client CPU ⇒ client-bound.

## Notes / gotchas

- Each run **builds** a prod bundle if `.next/BUILD_ID` is missing; `REBUILD=1` forces a
  rebuild (do this after code changes).
- The scripts kill only THIS project's `next` processes (safe alongside a sibling app).
- These supersede the earlier ad-hoc `scripts/*.sh` profiling one-offs.

## Typical chain

1. `/start-supabase` (stack up) → 2. `perf-profile suite sweep` to baseline → if slow,
`perf-profile cpu` (bound?) + `perf-profile slowest` (hot test?) → for bundle regressions,
`perf-profile bundle` → for TTI, `perf-profile page-load`.
