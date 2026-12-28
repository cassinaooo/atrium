---
name: client-instrumentation
description: "Sentry-only client instrumentation (errors/events/vitals/breadcrumbs/lifecycle) — the telemetry seam, environments, source maps, and the SM→Vercel/IAM wiring"
metadata: 
  node_type: memory
  type: project
  originSessionId: c2934242-b014-4226-a7ae-8eca750bc8e2
---

Client-side observability shipped in **PR #56** (branch `feature/client-instrumentation`).
Full architecture is in `AGENTS.md` ("Client instrumentation"); this records the
non-obvious bits + gotchas.

**One seam, one vendor.** `src/lib/telemetry.ts` is the ONLY module app code imports for
instrumentation — `trackEvent` / `captureError` / `breadcrumb` / `reportVital` /
`captureRequestFailure`. Backed solely by **Sentry** (`@sentry/nextjs`): errors+breadcrumbs
via captureException/addBreadcrumb; product events + Web Vitals via **Structured Logs**
(`Sentry.logger.info` — separate quota from errors, NOT `captureMessage`). Vercel
Analytics/Speed Insights were trialed then dropped. Everything is window- + DSN-gated →
complete no-op without `NEXT_PUBLIC_SENTRY_DSN`. (The anonymous `scrub()` PII filter was
REMOVED in #59 — telemetry forwards props as-is; PII capture is deliberate + consent-gated.)
Audio-engine failures are captured at the `PlayerProvider.onError` seam (see [[audio-player]]).

**Lazy-load + tree-shaking (PR #80, `feat/sentry-lazy-load`).** A source-map bundle analysis
(`/perf-profile bundle`) found the Sentry SDK was ~the biggest third-party in the client
bundle (~1MB orig src), shipped eagerly even when runtime-disabled. Fixed by INVERTING the
seam: `telemetry.ts` imports NO SDK and holds an injected client (`setSentryClient`);
`instrumentation-client.ts` **lazily `import()`s** + inits Sentry (gated on the build-inlined
`NEXT_PUBLIC_SENTRY_DISABLED`/`_DSN`) then registers it. Prod/preview → Sentry in its own
async chunk off the hydration critical path. Test build (disabled) + DSN-less builds →
**tree-shaken out** (test build static 2.7M→1.6M, 0 `@sentry` in client chunks); GOTCHA:
webpack still EMITS a chunk for a dead `import()`, so `next.config.ts` ALSO aliases
`@sentry/*`→`false` on the client (`!isServer`) when disabled to drop it. Gate keys on
**DSN-presence, NOT environment** (DSN wired to terraform `prod_preview`) → preview stays
enabled; do not narrow to `production`. Suite time unaffected (CPU-bound — see
[[project-playwright-parallel]]). The telemetry unit test now injects a mock client.

**Environments + test exclusion.** `src/lib/sentry-config.ts` (`resolveSentrySettings`,
unit-tested) is the shared on/off + environment decision for both entry files. Runs in
dev/preview/prod, tagged `development`/`preview`/`production`. Automated tests are excluded
via `NEXT_PUBLIC_SENTRY_DISABLED=1`, set by `playwright.config.ts` on its dev server
(Vitest never loads the instrumentation entry files, so it's already inert).

**Source maps.** `next.config.ts` wraps with `withSentryConfig` ONLY when
`SENTRY_CI_AUTH_TOKEN` is set (tokenless builds = plain config, unchanged). Upload
CONFIRMED on the first prod deploy after #56 merged ("Uploaded files to Sentry" + full
Source Map Upload Report in the Vercel build log); **PR #57** (`chore/sentry-silent-build`,
MERGED 2026-06-06) flipped `silent:false` -> `true` to quiet the build. Sentry is init'd
manually in the instrumentation files; the wrapper is build-time only.

**Follow-up PRs (open as of 2026-06-06):** **#58** `fix/audio-sourcebuffer-eviction` — the
gapless engine never evicted played audio, so a long snippet overflowed the single
SourceBuffer (QuotaExceededError → dropped chunk → MEDIA_ERR_DECODE → InvalidStateError
cascade; "Planning in Poetry" para 19 cut off at 7s). Fix: evict played audio
(`EVICT_MARGIN=120s`) + retry without dropping the chunk + stop feeding an errored element
+ eviction breadcrumb. **#59** `feat/request-failure-diagnostics` — `apiFetch` wrapper +
`captureRequestFailure` + `withLogging` body logging, correlated by `x-request-id`, for the
previously-swallowed save/share/reorder/profile failures. Per user decision #59 also
**removed the anonymous `scrub()` PII filter** — telemetry now forwards props as-is and PII
capture is deliberate + consent-gated (consent form planned at login).

**Naming (deliberate):** `SENTRY_CI_AUTH_TOKEN` is consistent end-to-end — the Secret
Manager secret name, the Vercel env var, AND what `next.config.ts` reads. No aliasing
(next.config passes `authToken` explicitly, so the non-default name is fine).

**SM→Vercel wiring (terraform).** Sentry env vars are provisioned from Secret Manager via
terraform (`terraform/app/main.tf` data sources → `terraform/app/env_vars.tf` Vercel vars), same
pattern as `GOOGLE_APPLICATION_CREDENTIALS_JSON` (see [[vertex-tts]]). Secrets in project
`<gcp-project>`: `SENTRY_DSN` → `NEXT_PUBLIC_SENTRY_DSN` + `SENTRY_DSN`;
`SENTRY_CI_AUTH_TOKEN`; `SENTRY_ORG`; `SENTRY_PROJECT`. Applied on merge to main
(`terraform.yml` applies on main, plan-only on PRs) — CONFIRMED `Apply complete! Resources:
5 added` on the #56 merge; no env-var race (the Vercel build read the vars after TF created
them, so the very first deploy was fully instrumented + uploaded maps).

**GOTCHA — per-secret IAM.** Secret Manager `secretAccessor`+`viewer` grants are
**per-secret** and do NOT carry over. New secrets 403 (`secretmanager.versions.get`) in
`terraform plan` until the terraform CI SA holds **both** roles on each. Not fixable in
terraform (data sources read at plan time, before any IAM resource applies) — it's a
one-time `gcloud secrets add-iam-policy-binding` per secret. This blocked the first plan;
granting unblocked it (`Plan: 5 to add`).

**CI.** `.github/workflows/ci.yml` — fast `checks` (lint/typecheck/unit/api) + a `ui`
job (real Supabase via `supabase/setup-cli`; `supabase/seed.sql` auto-seeds the
DISABLE_AUTH test-user; then the Playwright suite). DSN is non-secret; verified working
via a wire-level canary (`HTTP 200` + event id) tagged `environment=development`.
`/dev/crash` is a diagnostic route (404s in prod) that exercises the error boundary.

**Sentry dashboard (org `<sentry-org>`, project `reader-app`, id <sentry-project-id>).** Sentry
MCP connector available this session. Ingestion proven by the dev-VM canary (issue
READER-APP-1, env=development) — now RESOLVED as cleanup. **Pending real traffic, NOT
verifiable on demand:** events under `environment=production` / `=preview`. As of the merge:
0 prod/preview events (fresh deploy, no organic usage) and 0 structured-log events — this is
the measure-first posture, not a bug. Recheck later via the Sentry MCP: errors dataset + logs
dataset grouped by environment. `/dev/crash` 404s in prod, so prod errors only come from real
usage; preview events come from PR preview deploys being exercised.

**What's next:** offline-PWA (offline reading + an outbox for queued mutations — the
connectivity events here are the measure-first step), PostHog for product analytics behind
the same seam, more events (`item.archived`, reorder, TTS cache-miss / time-to-first-audio
timings).

**Push lifecycle telemetry (PR #102).** The Web Push path used to be 100% silent —
which is exactly how a placeholder VAPID secret broke ALL prod push with zero signal
(see [[project-share-notifications]]). Now: CLIENT (`push-client.ts`) drives the seam —
`breadcrumb("push", …)` at permission / vapid-fetch / subscribe / each no-op branch /
unsubscribe, and `captureError` on a REAL failure (malformed key, persist POST !ok,
thrown subscribe). SERVER (`push.ts` send path) stays on the backend convention =
`logger` → Vercel logs (`push.skip`, `push.send_start`, `push.send_done` summary,
`push.pruned`, `push.send_failed`) — NOT the Sentry seam (seam is client-only; and
`@sentry/nextjs` doesn't expose working named exports in a bare vitest/node import, so
don't import it into unit-tested libs). Telemetry never throws / never fails the share.

**LAZY-INIT RACE (PR #232, found tracing a prod journey):** `app.launched` had ZERO
events in prod PostHog AND Sentry, while every other event was captured. Cause:
`instrumentation-client.ts` calls `registerLifecycle()` SYNCHRONOUSLY at module load
(fires `app.launched`), but `setSentryClient`/`setAnalyticsClient` register LATER inside
the `await import()`s — so the boot event no-ops in BOTH vendors. Fix: `trackEvent` now
BUFFERS pre-registration events per-vendor (bounded 50, client-only) and each
`set*Client()` REPLAYS its buffer on register (clearing a client discards it) — same
remember-and-replay idea as `pendingDistinctId`, makes ordering moot. Any new boot-time
event is safe now. Verify prod via `/sentry-logs 'message:"app.launched"' --env production --prefix ''`.
