<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## The app lives under /app (basePath)

`next.config.ts` sets `basePath: "/app"`: every route, API, and public asset is
served under `/app/…` (tests `goto("/app/…")`, `curl :3000/app/api/…`). The apex
`/` is the separately-deployed static landing page (`landing/`, its own Vercel
project) — the app project rewrites `/` there, 307s logged-in users (session
cookie) to `/app`, and 308s legacy root paths (incl. the `/api/auth` OAuth
callback) into `/app`. URLs Next doesn't auto-prefix (raw fetch, audio src,
pushState, SW) go through `withBase()` from `src/lib/base-path.ts` — `apiFetch`
already applies it. Full map: `docs/landing-page-deploy.md`.

## Form factor

Primary target is **Galaxy Z Fold 6 unfolded** inner display, portrait: 884×1104 CSS px, `isMobile`, `hasTouch`. Don't author UI or screenshots against desktop viewports.

## Auth & local testing

`src/auth.ts` exports a wrapped `auth()`. Setting `DISABLE_AUTH=true` short-circuits the session check to a stub test user (`test-user`, or the per-worker `test-user-w<N>` when a `test-worker` cookie is present — see parallel Playwright in the Test layout section). Use it for any local UI test that needs an authenticated home screen. **Never** ship `DISABLE_AUTH=true` to a deployed environment.

Tests that exercise the real unauthenticated flow (the "Login page" describe in `tests/integration/ui/platform.spec.ts`) call `test.skip` when `DISABLE_AUTH=true` is set.

## Logging

`src/lib/logger.ts` emits structured JSON to stdout (one line per event). API routes wrapped with `withLogging` get `api.request`/`api.response` automatically. To consume logs in a test or debug session, capture stdout to a file (`/run-with-logs` does this).

## Client instrumentation (errors / events / perf / breadcrumbs)

Backend telemetry is covered by `logger`/`withLogging` (→ Vercel logs) + Supabase logs.
**Client** telemetry goes through ONE seam: **`src/lib/telemetry.ts`**, backed by ONE
vendor: **Sentry** (`@sentry/nextjs`). App code must import the seam, never the SDK
directly — that keeps the vendor swappable and PII-handling decisions in one place.
The seam itself imports NO SDK: it holds an injected client (`setSentryClient`) that
`instrumentation-client.ts` registers after it **lazily** `import()`s + inits Sentry —
so the SDK (the biggest third-party in the client bundle) lands in its own async chunk
off the hydration critical path. Until that resolves (and always during SSR), every
seam call is a safe no-op.

- `trackEvent(name, props)` — typed product events (`link.saved`, `snippet.saved`,
  `snippet.played`, `share.*`, `app.*`) → **`Sentry.logger.info`** (Structured Logs:
  separate quota from errors, queryable attributes) + a breadcrumb. **Not**
  `captureMessage` (that creates an Issue per event and burns the error quota).
- `captureError(err, ctx)` / `breadcrumb(cat, msg, data)` — → Sentry errors/breadcrumbs.
- `reportVital(metric)` — Web Vitals → `Sentry.logger.info` (100% of sessions, vs the
  10% trace sample). `WebVitalsReporter` in the layout feeds it via `useReportWebVitals`.
- Props are forwarded to Sentry **as-is** — there is no key-based PII filter (the previous
  anonymous `scrub()` was removed). Callers decide what to pass; `TelemetryProps` keeps
  values to bounded primitives by type. Add new event names to the `TelemetryEvent` union,
  not as free strings.
- **`captureRequestFailure(err, ctx)`** captures user content/PII by design: it attaches the
  full request URL + request/response **bodies** (raw, capped) so
  a swallowed save/share/reorder failure is debuggable end-to-end. Client API calls go
  through **`apiFetch`** (`src/lib/api-fetch.ts`), which tags each request with
  `x-request-id` and calls this on a network error / non-2xx; **`withLogging`** logs the
  matching request/response bodies server-side (text only — never the TTS audio) under the
  same id, so Sentry (stack) ↔ Vercel logs (bodies) correlate. PII-bearing, so it's meant
  to be **consent-gated** at login.
- **Posture: full capture, prune later.** The goal is to see every piece of data in & out —
  requests, user actions, lifecycle/interrupts. There is no anonymous filtering: `scrub()` is
  gone and Sentry breadcrumb URLs are not query-stripped, so PII (saved links, emails) can
  appear. The one exception: **never log audio bytes** — `withLogging` skips binary bodies
  (the TTS `audio/mp4` stream); audio is recovered from the content-addressed cache instead.
  PII capture is gated by login **consent**; excessive signal gets pruned as the app matures.

Wiring: `src/instrumentation-client.ts` (gated, **lazily-imported** `Sentry.init` with
`enableLogs` + offline transport, then `setSentryClient` into the seam +
`registerLifecycle()` + nav breadcrumbs), `src/instrumentation.ts`
(server/edge Sentry + `onRequestError`), `src/app/{error,global-error}.tsx` (capture
render errors — Next 16 passes **`unstable_retry`**, not `reset`), `src/lib/lifecycle.ts`
(foreground/background, Page Lifecycle freeze/resume, online/offline, PWA install).
Audio-engine failures are captured at the `PlayerProvider` `onError` seam with the
`gapless`/native strategy.

**Environments.** `src/lib/sentry-config.ts` (`resolveSentrySettings`, unit-tested) is
the shared on/off + environment decision for both entry files. Sentry runs in **dev,
preview and prod**, tagged by environment so streams stay separate: `production`/`preview`
from `VERCEL_ENV`/`NEXT_PUBLIC_VERCEL_ENV` on Vercel, `development` under local `next dev`
(put the DSN in `.env.local` to opt in locally). Override the name with
`NEXT_PUBLIC_SENTRY_ENVIRONMENT`. **Automated tests are excluded** via
`NEXT_PUBLIC_SENTRY_DISABLED=1`, which `playwright.config.ts` sets on its dev server
(Vitest never loads the instrumentation entry points, so it's already inert).

**Everything is gated on a real `window` + a DSN** (and the kill-switch), so with no DSN
it's a complete no-op. The on/off decision is also a **build-time constant**
(`NEXT_PUBLIC_SENTRY_DISABLED`/`_DSN` are inlined): when off — the Playwright test build
(`NEXT_PUBLIC_SENTRY_DISABLED=1`) and any DSN-less build — Sentry is **tree-shaken out of
the client bundle entirely** (the gated `import()` is dead-coded, and `next.config.ts`
aliases `@sentry/*` to `false` on the client to drop the orphaned chunk too — webpack
emits a chunk for a dead dynamic import otherwise). The gate keys on DSN-PRESENCE, not
environment, so **preview AND prod both keep Sentry** (DSN wired to terraform
`prod_preview`); do not narrow it to `production`. Egress is direct-to-Sentry, so `next.config.ts` CSP
`connect-src` must keep the `*.sentry.io` grant — same class of silent-failure as the
`media-src blob:` gotcha; guarded by `tests/unit/csp-telemetry.test.ts`. `/dev/crash`
is a diagnostic route (404s in prod) that exercises the error boundary.

**PostHog (product analytics).** The SECOND vendor behind the SAME telemetry seam
(funnels/retention). `trackEvent` fans EVERY event to Sentry (durable diagnostics) but
only the curated **`PRODUCT_ANALYTICS_EVENTS` allowlist** to PostHog — the rest
(`audio.*`, `align.*`, `seek.*`, `scrub.*`, `sr.probe`, `web_vital`, …) are engineering
diagnostics that would flood product analytics and burn quota. Adding an event to that
`Set` in `telemetry.ts` is the ONE step that promotes it to a product metric.
`instrumentation-client.ts` lazily `import()`s **posthog-js** (its own async chunk),
inits it **privacy-locked** — `autocapture:false` (never scrape reading content),
`capture_pageview:false` (the instant-overlay app puts snippet ids in the URL — we emit
explicit `reader.opened`/`reading.completed` events instead), `disable_session_recording`,
`respect_dnt`, `person_profiles:'identified_only'` — then `setAnalyticsClient` into the
seam. Users are identified by their **internal (non-PII) user UUID** only (root layout
`auth()` → `PostHogIdentifier` → `identifyUser`); NO email/name is ever a person prop.
The PII-bearing seam paths (`captureRequestFailure`, breadcrumbs) stay **Sentry-only** —
they never reach PostHog. **Server-authoritative** events the client can't emit (or that
an ad-blocker would eat) go through **`telemetry-server.ts`** (posthog-node, flush-per-call):
`share.received` + `push.sent` on the shares POST route, keyed on the recipient's id.
Token-by-env is NOT branched in code — Vercel injects the PUBLIC per-env project token
into **`NEXT_PUBLIC_POSTHOG_KEY`** (prod→prod / preview→preview / local+CI→dev; plain
per-env vars via terraform, NOT Secret Manager — the token is public). Gated exactly like
Sentry: a key-less or `NEXT_PUBLIC_POSTHOG_DISABLED=1` build (the Playwright build) tree-
shakes posthog-js out (`next.config.ts` aliases it to `false`) and no-ops. Egress is
direct-to-PostHog, so CSP `connect-src` must keep the **`*.posthog.com`** grant (guarded
by `tests/unit/csp-telemetry.test.ts`). **GOTCHA:** ad-blockers (Brave Shields / uBlock)
block `*.posthog.com` AND `*.sentry.io`, so analytics silently vanish while validating a
preview — test with Shields down / plain Chrome. `resolvePosthogSettings`
(`src/lib/posthog-config.ts`, unit-tested) is the shared on/off decision.

**Source maps.** `next.config.ts` wraps the config in `withSentryConfig` to upload
source maps (de-minified prod/preview stack traces), but **only when `SENTRY_CI_AUTH_TOKEN`
is set** — tokenless builds (local/CI) get the plain config, fully unchanged (guarded by
`tests/unit/sourcemaps-config.test.ts`). On Vercel (prod+preview) the build sees
`SENTRY_CI_AUTH_TOKEN` + `SENTRY_ORG` + `SENTRY_PROJECT`, and the runtime sees
`NEXT_PUBLIC_SENTRY_DSN` + `SENTRY_DSN` — all wired from **Secret Manager** via Terraform
(`terraform/main.tf` data sources → `terraform/env_vars.tf` Vercel env vars, same pattern
as `GOOGLE_APPLICATION_CREDENTIALS_JSON`), not tfvars or manual dashboard entries. Upload failures are non-fatal (a bad
token / Sentry outage won't break a deploy), and maps are deleted after upload (never
served to users). Sentry is still init'd manually in the instrumentation files; this
wrapper is build-time only.

## Skill ecosystem (in `.claude/skills/`)

| Skill | When |
|---|---|
| `/run-with-logs` | Spin up dev server with `DISABLE_AUTH=true`, optional `--inspect`, logs to `/tmp/server.log`. Almost always step 1. |
| `/screenshot <path>` | One URL → one PNG at Fold 6 viewport, DPR 0.5. |
| `/adhoc-ui-screenshot` | Multi-step Playwright flows that produce labelled PNGs. Template: `.claude/skills/adhoc-ui-screenshot/scripts/template.mjs`. |
| `/upload-to-transfer` | Push a file to `gs://vps-transfer-area` and return a 1-hour signed URL. |
| `/interpret-screenshot-with-gemini` | Send an image to Vertex AI Gemini 2.5 Flash, return the text answer. Avoid Claude vision tokens. |
| `/attach-debugger` | Connect to the V8 inspector, set a breakpoint, evaluate an expression, optionally verify against a log file. Needs `/run-with-logs INSPECT=1`. |
| `/perf-profile` | Measure/maintain performance against a prod build: `suite` (worker-count sweep, CPU-bound vs I/O-bound, slowest tests), `bundle` (client JS by package), `page-load` (server SSR vs client CPU per route). Needs a test Supabase stack. |
| `/promo-admin` | Create/disable promos, promo codes and refs; signup reports ("create a new ref Z for user ABC"). Local stack or operator-gated prod DB. |

Each `SKILL.md` lists its typical chain at the bottom — read those before invoking.

## First-run checklist (fresh VM / new clone)

Run these once before anything else:

```bash
npm install                          # installs next and all deps — required before dev server
npx playwright install chromium      # screenshot/UI-test skills fail without this
# Use a real email that maps to a GitHub account — NOT a placeholder. Vercel's
# deploy check fails with "No GitHub account was found matching the commit
# author email address" otherwise, turning every PR red on a non-code issue.
git config user.email "you@your-real-github-email.com"
git config user.name "Your Name"
```

Then create `.env.local` and `.env.test` (both gitignored, both required):

```bash
supabase start
# copy Project URL, Publishable key, Secret key from `supabase status` output into both files
# see .env.example and .env.test.example for the exact key names
```

> **Note:** `/start-supabase` gives each worker clone an isolated stack (port block +
> Docker project-id derived from `$PWD`) so parallel agents don't collide on the shared
> `:54321` stack / `test-user`. **Caveat:** this VM can't run two *full* stacks at once
> (the storage + analytics containers fail their health checks under the load). For a
> second concurrent worker, bring the stack up lean —
> `supabase start -x storage-api -x imgproxy` with `[analytics] enabled = false` (keep
> `[storage] enabled = true`; a migration references `storage.objects`).

## Local development stack

API integration tests (`tests/integration/api/`) mock all external deps and only need `AUTH_SECRET` — they run without a real DB. UI/Playwright tests need a real DB.

**Starting the local Supabase stack (Docker):**

```bash
supabase start          # first run pulls ~500 MB of images (postgres, gotrue, kong…) — allow 5–10 min
supabase status         # shows local URL + publishable/secret keys
supabase db reset       # applies migrations in supabase/migrations/ (restarts containers)
supabase db query "…" --local   # run SQL against the local DB
```

The local stack credentials belong in `.env.local` (gitignored). The schema lives in `supabase/migrations/`. The DISABLE_AUTH test user (`google_id = 'test-user'`) **plus the per-worker users `test-user-w0..w15`** (for parallel Playwright — see the Test layout section) are seeded automatically by `supabase/seed.sql` on `supabase start` / `supabase db reset` (and the same file seeds them in CI's `ui` job). To (re)seed the default user by hand:

```bash
supabase db query "INSERT INTO users (google_id, email, name) VALUES ('test-user', 'test@test.com', 'Test') ON CONFLICT (google_id) DO NOTHING" --local
```

`.env.test` (gitignored) is the source of truth — copy the values from `supabase status` there first, then sync to `.env.local`. After `supabase db reset` the dev server may need a restart since containers are recycled.

## Test layout

**CI** (`.github/workflows/ci.yml`, on PRs + pushes to `main`): a fast `checks` job
(`npm ci` → `lint` → `typecheck` (`tsc --noEmit`) → `test:unit` → `test:api`, no
services) and a `ui` job (gated on `checks`) that boots a real Supabase stack via
`supabase/setup-cli` + `supabase start`, **builds a production bundle**, and runs the
Playwright suite headless **across 4 parallel workers**. Run the fast checks locally
before pushing with
`npm run lint && npm run typecheck && npm run test:unit && npm run test:api`.

**Parallel Playwright (per-worker DB isolation).** The UI suite runs `workers: 4` in
CI. Each worker authenticates as its OWN seeded user (`test-user-w0..w15`, see
`supabase/seed.sql`): the shared `tests/integration/ui/_fixtures.ts` sets a
`test-worker` cookie keyed on `parallelIndex`, and the `DISABLE_AUTH` stub in
`src/auth.ts` resolves the app to that worker's user — so workers share one DB without
delete-all collisions. Convert a spec by importing `test`/`expect`/`supa*` from
`./_fixtures` and using the `uid` fixture (this worker's user id, clean slate per
test); see the header comment in `_fixtures.ts`. CI runs against a **production build**
(`npm run start`), not `next dev` — dev's on-demand route compile throttles parallel
workers; the build is a dedicated CI step. Local single-spec runs use `next dev` for
fast iteration; for a full local run use **`npm run test:ui:full`**, which builds and
runs in the same prod mode (1 worker/core, deterministic, ~6× faster on the suite and
green instead of cold-compile-flaky).

- `tests/unit/` — Vitest, no server.
- `tests/integration/api/` — Vitest, mocked auth/db, tests route handlers in-process.
- `tests/integration/ui/` — Playwright, organized **one file per feature DOMAIN**
  (`collection`, `reorder`, `reading-view`, `typography`, `snippets`,
  `snippet-refine`, `audio-playback`, `sentence-seek`, `continue-playback`,
  `sentence-refine-breathe`, `sharing`, `lists`, `notifications`, `install-pwa`,
  `offline`, `settings-flags`, `mastbar-clearance`, `passage-sr`, `platform`), each
  grouped into `test.describe` blocks by sub-feature. **To add a UI test, find the
  matching domain file and describe** (or add a describe) rather than creating a new
  spec file — merge same-screen tests to share one navigation (the suite is
  CPU-bound on page-load + hydration, so fewer navigations = less CI time). Scope any
  `test.use`/`beforeAll`/`afterEach` to its own describe so it can't leak across a
  merged file. Two workflows:

  **Simplest (Playwright manages the server):**
  ```bash
  supabase start
  npx playwright test tests/integration/ui/<spec>.spec.ts
  ```
  Locally the `webServer` config in `playwright.config.ts` starts `npm run dev` with `DISABLE_AUTH=true` automatically and reuses an existing server if port 3000 is already up. (In CI it runs `npm run start` against a prebuilt prod bundle instead — see the parallel-Playwright note above.)

  **Full-suite run (verification, not iteration):**
  ```bash
  supabase start
  npm run test:ui:full      # next build → PROD=1 playwright test
  ```
  `PROD=1` flips the same config to prod mode: serves `npm run start` (not `next dev`), runs 1 worker/core, and does NOT reuse an existing `:3000` server. Use this for "is it actually green before I push" — it mirrors CI (deterministic, no cold-compile flakiness) and is ~6× faster on the suite than the dev path. Pay the upfront build.

  **When you also need logs (interactive dev):**
  ```bash
  supabase start
  /run-with-logs          # starts server on 3000 (or 3001 if 3000 is busy)
  export BASE_URL=http://localhost:3000
  npm run test:ui -- <spec>
  ```
  Note: if another Next.js app is running on the same VM it may hold port 3000; check with `lsof -i :3000` and kill or use the port that `/run-with-logs` reports.

  Screenshots are off by default; opt in per-run with `export SCREENSHOT_DIR=…`.

Same-origin test fixtures live under `public/__test__/`.

## Server-side module boundaries

`jsdom` v29 has a hard runtime incompatibility with Vercel's Node.js runtime: it
synchronously `require()`s `@exodus/bytes` (ESM-only), which throws `ERR_REQUIRE_ESM`
instantly. This crashes **any** deployed route that imports it — not just the link
route. (It bit the snippet view page and the share route once `render-markdown.ts` /
`extract.ts` pulled in jsdom: fine in local dev, instant 500 on Vercel.) **Do not
import `jsdom` (or `dompurify`, which needs a jsdom window on the server) in any
module reachable from a route.** `src/` is now entirely jsdom-free; a regression
guard (`tests/unit/no-jsdom-in-src.test.ts`) fails the build if that changes.

## Database access (direct Postgres, NOT PostgREST)

Table reads/writes go through **`src/lib/pg.ts`** — a pooled, same-region
**direct Postgres** connection (node-`pg`), NOT supabase-js/PostgREST. This
recovers the ~150–300ms-per-call PostgREST HTTP hop the old path paid (and
collapses the old `getUserId()` + query two-hop list reads into a single users
`JOIN`). The seam exposes `query` / `queryOne` / `execute` / `withTransaction` /
`buildSet`; the six data modules (`db.ts`, `snippets-db.ts`, `lists-db.ts`,
`shares-db.ts`, `push-db.ts`, `provision-user.ts`) build on them. **Write new
table access against `src/lib/pg.ts`, not `createServiceClient().from(...)`.**

- **Connection:** `DATABASE_URL`. Prod = the Supabase **Supavisor transaction
  pooler** (`*.pooler.supabase.com:6543`); local = the stack URL from
  `/start-supabase`. Connects as the `postgres` owner role, which **bypasses RLS**
  exactly like the old service-role key. Transaction pooling means no named
  prepared statements — `pg` only uses them with a `name`, which we never pass.
- **Timestamps** are re-emitted as ISO strings (the `created_at: string` contract)
  via a global `pg` type parser, so returned shapes match the old JSON path.
- **Storage stays on supabase-js.** `audio-cache.ts` and `alignment.ts` use the
  Supabase **Storage** REST API (`db.storage.*`), which a SQL connection can't
  replace — they keep `createServiceClient()` from `src/lib/supabase.ts`.
- **Creds:** `DATABASE_URL` is wired Secret Manager → terraform → Vercel
  (`var.enable_direct_pg`, mirroring `enable_push` — operator creates the SM
  secret, then flips the flag). Parity is guarded by
  `tests/integration/db/parity.test.ts` (real-DB, gated; not in the no-services
  CI `checks` job — run with `npm run test:db`).

The jsdom-free building blocks:

| File | Imports jsdom? | Used by | For |
|---|---|---|---|
| `src/lib/ssrf-fetch.ts` | No | fetch-meta | SSRF-safe fetch |
| `src/lib/fetch-meta.ts` | **No** (regex) | link route, share route | page title/og metadata |
| `src/lib/render-markdown.ts` | **No** (marked + `sanitize-html`) | (server-safe primitive; the reading view now renders client-side via `render-markdown-client.ts` — see "Reading view = INSTANT client overlay") | Markdown → safe HTML (server) |
| `src/lib/render-markdown-client.ts` | **No** (marked + browser DOMPurify) | snippet editor preview (client) | Markdown → safe HTML (client) |
| `src/lib/html-to-markdown.ts` | **No** (turndown bundles domino) | snippet editor (client) + snippets API | HTML → Markdown |
| `src/lib/speakable-text.ts` | **No** (marked + regex) | snippet editor (client) + TTS route (server) | Markdown → plain spoken text |
| `src/lib/tts.ts` | **No** (Vertex REST) | snippet/share TTS routes (server **only** — pulls `google-auth-library`) | text → spoken **AAC/fMP4** (buffered `synthesizeSpeech` + streaming `streamSpeechFmp4` via `streamGenerateContent`) |
| `src/lib/fmp4.ts` + `src/lib/aac-encoder.ts` | **No** (WASM + mp4-muxer) | tts.ts (server **only**) | PCM → AAC-LC → fragmented MP4; encoder is vendored `vo-aacenc` WASM (Apache-2.0, `src/lib/vendor/`) |
| `src/lib/tts-http.ts` | **No** (pure) | TTS routes | buffered + Range (206) `audio/mp4` serving for native/iOS<17.1 |
| `src/lib/audio-cache.ts` | **No** (crypto + supabase-js) | TTS routes (server **only**) | content-addressed fMP4 cache in Supabase Storage (`.m4a`; format in the key) |
| `src/lib/markdown-segments.ts` | **No** (marked + regex) | TTS route (`?seg=N`) + view page (server) + paragraph queue | split markdown into paragraph blocks (`segmentMarkdown`) for paragraph playback/highlight |
| `src/lib/lists-db.ts` | **No** (direct pg) | lists API (server **only**) | Lists CRUD + membership (`list_id`) + archive/delete/share cascades |
| `src/lib/share-payload.ts` | **No** (pure) | shares-db + shares API + ShareSheet | snapshot an item/snippet/list into a share copy; email normalize/validate |
| `src/lib/shares-db.ts` | **No** (direct pg) | shares API (server **only**) | create/claim/accept/reject user-to-user shares |
| `src/lib/share-notification.ts` | **No** (pure) | shares API + push | `formatShareNotification` → the verbatim notification text |
| `src/lib/push-db.ts` | **No** (direct pg) | push API + push.ts (server **only**) | store/list/delete Web Push subscriptions |
| `src/lib/push.ts` | **No** (`web-push`, server **only**) | shares API | send a VAPID Web Push to a recipient's browsers |
| `src/lib/display-name.ts` | **No** (pure) | UserMenu + CollectionRow + SnippetView | avatar initial + first-name attribution |

**Sharing (user-to-user) — inbox = real rows.** A `shares` table holds a
one-time COPY (`payload` snapshot, no live sync) sent from a sender to a
recipient *email*. If the email has no account yet the share is `pending` and
gets claimed on that email's next sign-in (`provisionUser` →
`claimPendingShares`, wired in `src/auth.ts`). A share landing in an existing
account (or claimed at sign-in) **materializes immediately** as a real
recipient-owned snippet/item row with `archival_status = 'inbox'` +
`shared_by_user_id`/`shared_by_name` (linked back via
`shares.inbox_snippet_id`/`inbox_item_id`; legacy received shares materialize
lazily on the first Inbox read). The **Inbox** tab (`/inbox`) therefore renders
the SAME `CollectionRow`/`SnippetView` as the Collection — only the actions
differ: card ⋯ menu = **Save / Dismiss**, reading view = Save replaces Refine,
trash = Dismiss, no Share/Edit/Download/Archive. Save flips the row to `active`
at the top of the Collection (dedupe-on-save: an identical active row discards
the copy); Dismiss soft-deletes it; the share's status tracks
(`accepted`/`rejected`). The verbatim `body_markdown`/`speech_text` copy means
the content-addressed TTS cache hits the sender's audio through the NORMAL
snippet TTS route (the old `/api/shares/[id]/tts` in-tab route is gone). Each
share carries a `short_id` for the **`/i/<short>` deep link**. Addressed
(email) shares are recipient-only: anyone else gets a "Passage not found"
dialog — existence is never leaked; apex `atrm.app/i/<short>` redirects in,
query preserved. The deliberate exception is **Copy link** (ShareSheet):
it mints a claimable TEMPLATE share (`status='link'`, addressed to nobody) and
copies `atrm.app/i/<short>?utm_source=share&utm_medium=copy_link&ref=<code>` —
ANY signed-in opener claims their own copy (child `received` row via
`resolveShareShortId`; multi-claim, idempotent per user — the sender included:
a self-share lands in the inbox and dedupe-on-save keeps it a no-op). An /i
link whose row is still in the Inbox lands ON `/inbox` (`?open=<rowId>` →
`SharedList` opens the reader OVERLAY via pushState), so **Back closes to the
Inbox** — never the login history entry (session-independent by construction;
saved rows keep the direct `/passages/<id>` route). The
`ref` is the sharer's lazily-minted
`referral_codes` code so driven signups attribute to them through the normal
attribution pipeline. "from {sender}" shows
on cards and the reading-view meta wherever `shared_by_name` is set — Inbox,
Collection and Archive. A global `ShareProvider` in the root layout owns the
`ShareSheet`; cards open it via the card's **3-dots menu** (`CardActionsMenu` →
Share). Holding a card is **reorder-only** (dnd-kit). Snippets have
drag-reorder too (`/api/snippets/reorder`, mirroring items).

**Lists (grouping Articles/Passages).** A `lists` table + a single nullable
`list_id` FK on `items`/`snippets` (schema-enforced "at most one list").
In-list rows are EXCLUDED from the Collection/Archive queries (`list_id is
null` in `getItems`/`getSnippets`/`getArchived*`) — only the parent list card
shows ("List · {n} items", bulleted-list glyph). Inside a list, children are
ordered by the SAME `collection_position` key the merged home uses (free while
the row is in a list), so `/api/collection/reorder` (type
`article|passage|list`) powers both surfaces. A child's `archival_status`
TRACKS its list: archive/restore/share/dismiss cascade transactionally
(`lists-db.ts`); delete asks (ListDeleteDialog → `?mode=delete-items` vs
`release-items`). Add/Remove membership ONLY via `/api/lists/[id]/entries`
(adopts list status, lands on top; removal restores to Collection/Archive
top) — never a bare `list_id` write. List detail = pushed route `/lists/[id]`
(back + "Atrium · {title}", no tab bar, pencil FAB → rename); the "Add to
List" picker (`ListPickerProvider`, root layout) is ALSO the only
list-creation surface ("New list…"). Sharing a list sends ONE inbox card whose
payload snapshots every child (`buildListPayload`); Save materializes the
whole list active. In-list items have NO individual Archive/Delete (menus and
reading view swap them for Remove from List). **Adding to a list neither
navigates nor refetches** (owner: bulk-adding must be instant) — the picker
fires the targeted `list:item-added` event (snippet-events) and the mounted
providers adjust OPTIMISTICALLY (drop the card, bump/insert the count).
Released rows (delete-release, reading-view remove) reappear via the coarser
`collection:changed` event → providers refetch SILENTLY (no loading flag, so
no skeleton flash).

**Share notifications (Web Push).** When a share lands in an existing account
(`createShare` → `received`), `POST /api/shares` fires a **Web Push** to the
recipient's registered browsers — text **verbatim**: `"{name} shared a
{snippet|link} with you: {title}"` (`formatShareNotification`; `{name}` is the
sender's first name). The browser subscribes via the **`src/lib/push-client.ts`**
seam (`pushManager.subscribe` → `POST /api/push/subscribe`, public key from
`GET /api/push/vapid`); `public/sw.js`'s `push` handler calls
`showNotification(title)`. **Permission is requested explicitly** — from the
pre-permission explainer ("Allow") or Settings → Save, **never on load**;
`PushRegistrar` (root layout) only RE-SYNCS an already-granted subscription. See
the **Notification settings + explainer** section below. Push is **best-effort
and never fails the share**:
no VAPID keys → `push.ts` no-ops; a `404/410` from the push service prunes the
dead subscription. **Pending shares don't push** (no account/subscription yet —
they surface in the tab on claim-at-signin). Keys are `VAPID_PUBLIC_KEY` /
`VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (Secret Manager → Vercel via terraform,
**gated by `var.enable_push`** so `plan` stays green until the secrets exist;
absent locally = no-op). Real OS-notification delivery is **device-only** (no
FCM/autopush in CI, like background audio); Vitest covers the exact text + send
+ prune, and `notifications.spec.ts` stubs `pushManager.subscribe` to assert the
subscribe→DB wiring.

**GOTCHA — VAPID key must be VALID, not just present (the prod incident).** The
prod `VAPID_PUBLIC_KEY` was once wired to the literal placeholder `<PUBLIC_KEY>`
(Secret Manager value never filled in). It's non-null, so it passed the client's
null-check, then `atob()` threw on the angle brackets inside `subscribeForPush`'s
swallowed try/catch → **zero subscriptions created, for everyone, silently**.
Guard: `isValidVapidPublicKey` (`src/lib/push-platform.ts`, base64url + 65-byte
P-256) is enforced **both** in `/api/push/vapid` (serves `null` + logs
`push.vapid_key_invalid` on a malformed key) and in `push-client.ts` (a bad key
is a captured error, never a downstream throw). The real key is an **operator
step** — `claude-vps` has no Secret Manager access; verify the served key is 87
base64url chars (`curl …/api/push/vapid`), not a placeholder.

**Push telemetry (so the next failure isn't silent).** The whole client lifecycle
goes through the telemetry seam: breadcrumbs at permission / vapid-fetch /
subscribe / each no-op branch / unsubscribe, and `captureError` on a REAL failure
(malformed key, persist POST !ok, thrown subscribe) → **Sentry**. The server send
path is legible in **Vercel logs** (`logger`, the backend-telemetry convention —
and where this bug was actually diagnosed): `push.skip` (`no_vapid_keys` /
`no_subscription`), `push.send_start`, a `push.send_done` summary
(attempted/delivered/pruned/failed), `push.pruned`, `push.send_failed`. None of
it ever throws or fails the share.

**iOS Safari tab vs installed PWA.** iOS exposes the Web Push API **only to a PWA
added to the Home Screen** (standalone) — in a Safari tab `PushManager` /
`Notification` are absent, so subscribing can't work and the OS prompt never
appears. `detectPushPlatform()` (→ pure `pushPlatform`) distinguishes this
recoverable **`needs-install`** state from genuinely `unsupported`; Settings + the
explainer show `NotificationInstallGuidance` (Add to Home Screen) instead of a
toggle that silently no-ops. `notificationStatus` takes an optional `platform`
(defaults to `ready`).

**Notification settings + explainer.** Settings has a **data-driven** Notifications
section (`src/lib/notification-types.ts` `NOTIFICATION_TYPES`, today one entry:
"Shared with me" / "Content sent by friends") — a toggle per type; the OS prompt
fires **only on Save**, never on toggle. A pre-permission **"Enable notifications?"**
modal (`NotificationExplainer`) shows BEFORE the OS API is ever called: **Allow**
→ real OS request + subscribe, **Deny** → dismiss without asking. It surfaces on
the **Inbox** (`/shared`), NOT on Home — the first Home render is kept calm. Two
opportunities live on the Inbox, at most one per visit (`pickInboxSurface`,
inbox-first): once unconditionally on the first Inbox visit (while
`Notification.permission==='default'`) and once more if not-granted **and** ≥1
share received — gated by `localStorage` flags (`InboxNotificationGate` + pure
`shouldShowExplainer`/`pickInboxSurface`/`decideSaveAction` in
`src/lib/notification-gating.ts`; flag key `notif.explainer.inbox.seen`).
**OS-denied is a dead end by design** — once
denied, `requestPermission()` no-ops and there's no web API to deep-link into
browser/OS settings (Android Chrome tab AND installed PWA), so we show generic
recovery guidance (`NotificationDeniedGuidance`) instead of a broken toggle. Prefs
are **client-only** (localStorage, subscribe-gated): the single type maps 1:1 to
the only push, so off→`unsubscribeFromPush`, on+Save→subscribe. A second type would
need server-side per-type send-gating. **Save is change-gated** (disabled unless
the toggles differ from the last save, OR a type is on but the OS was never asked —
so a client that dismissed the explainer can still enable from Settings), and a
**status line** (`notificationStatus` → on / off / blocked / unsupported) makes the
effective state legible (granted-but-muted vs OS-blocked vs never-asked). The
opt-in funnel is instrumented through the telemetry seam:
`notif.explainer.{shown,allowed,denied}` + `notif.settings.saved`. Tested in
`tests/integration/ui/notifications.spec.ts` (stub `Notification.permission`
+ `requestPermission` via `addInitScript`) + Vitest for the pure gating/storage/status.

**Reading view = INSTANT client overlay (home → passage).** Tapping a passage on
home does **not** navigate — a global `ReaderProvider` (root layout, like
`ShareProvider`) renders the reading view as a full-screen client **overlay**
(`ReaderOverlay`, `.reader-overlay` z-index 44 — above home's masthead/nav/fab,
below the docked `MiniPlayer` 45 and sheets/menus 50+) from the snippet the home
list **already holds** (`openReader(entry.snippet)`), so there is **zero** server
round-trip and the transition is instant. The reading-view props that used to be
computed on the server (`renderedHtml` + per-paragraph `segments` + `audioVersion`)
are now derived **in the browser** by `src/lib/reader-props.ts`
(`readerPropsFromSnippet` → `planReading` + `renderMarkdownClient` + `clipVersion`),
which is why the snippet page no longer SSRs them. The per-paragraph `?v=` audio
token is `clipVersion` (`src/lib/clip-version.ts`) — a content-stable browser hash,
**NOT** the server's sha256 storage key: the `/tts` route derives the real cache key
from `?seg=N` (`renderClip`), so `?v=` only needs to bust the browser cache when the
text changes. `SnippetReader` wraps `SnippetView` for both surfaces; `SnippetView`
takes `onExit`/`onContentRefresh` seams so the same component works in the overlay
(close + refetch) and on the route (`router.push("/")` + `router.refresh()` defaults).
The URL still becomes `/snippets/[id]` via **native `history.pushState`** (Next 16's
App Router tracks it through `usePathname`), so deep-link / share / back behave; one
`usePathname` effect in `ReaderProvider` closes the overlay on navigate-away (Back to
home, or a forward push to `…/edit`) and **reopens** it (refetched) on Back onto a
held passage URL — since the native pushState leaves home in the route slot. A **cold
load** of `/snippets/[id]` (deep-link / refresh / share-open) falls to the real route,
which is now thin: server does only `auth()` + one `getSnippet`, then mounts the reader
**client-only** (`SnippetReaderClient` via `next/dynamic({ ssr:false })`, skeleton
fallback) because `renderMarkdownClient` (DOMPurify) no-ops during SSR. Archiving /
deleting from the overlay fires `notifySnippetRemoved` (`src/lib/snippet-events.ts`)
so the still-mounted home `SnippetsContext` drops the row. Measured tap→content
(localhost, no network): overlay ~70 ms median vs. the old route ~126 ms and far more
variable — and the gap widens on a real device, where only the old path pays the
browser→Vercel + DB round-trip.

**Audio player (client):** a global `PlayerProvider` in the root layout
(`src/app/layout.tsx`) owns one shared `<audio>` + an imperative MSE/native
`AudioEngine` (`src/lib/audio-engine.ts`) + a pure reducer (`src/lib/player-queue.ts`);
`MiniPlayer` is the persistent bar. The lock-screen / background `mediaSession`
wiring (metadata + play/pause/next/prev/seek handlers + position state) lives in
`src/lib/media-session.ts` (factored out so it's unit-testable without React).
**MSE needs `media-src 'self' blob:` in the `next.config.ts` CSP** (blob: media
URLs) — otherwise playback silently fails. Paragraph playback = one track per
paragraph (`segmentMarkdown` → `?seg=N`), so the playing track index drives the
paragraph-level highlight.

**Spoken-SENTENCE highlight + follow-scroll (reading view).** Within the playing
paragraph, the sentence currently being spoken is highlighted (its paragraph
mates dimmed) and the view continuously scrolls to keep it ~1/4 down the screen.
The TTS engine returns **no word timestamps** (verified: Gemini `generateContent`
audio parts carry only PCM — see `src/lib/tts.ts`), so the active sentence is
**estimated** from per-paragraph playback progress, weighted by sentence length
(`src/lib/sentence-split.ts`). Sentences are wrapped in `<span data-sentence=k>`
client-side via `DOMParser` (`src/lib/wrap-sentences.ts` — browser global, NOT the
jsdom package, so the no-jsdom rule is unaffected) and baked into the HTML React
renders so the spans survive re-renders. `src/hooks/useSpokenScroll.ts` runs a rAF
loop that extrapolates time between `timeupdate`s, toggles the highlight, and eases
the scroll toward the anchored target (`src/lib/smooth-follow.ts`); it honors
`prefers-reduced-motion` with discrete instant jumps.

**Forced-alignment "refining" state + audio-certainty gate (alignment-on only).**
When `isAlignmentEnabled()`, the estimate is upgraded to real per-sentence timestamps
(forced alignment — see the `project-forced-alignment*` memory). A sentence the client
has requested render+alignment for and is still waiting on (the fetching/aligning
case) **breathes** — `data-refining` drives a `0.2↔0.5` opacity pulse (1.8s)
(`@keyframes ssh-breathe`), settling on the subtle dim once it's rendered AND its start
is **certain** (`sentenceStartCertain`). It's a pure function of refinement state
(`src/lib/refining.ts` `refiningSentenceKeys`), **scoped to the active paragraph + a
tapped (pending-seek) paragraph** — NOT the warm-ahead prefetch (alignment is still
fetched ahead via `alignWarm`; breathing just isn't painted on background prefetch, or it
lights up far paragraphs the reader isn't looking at). Applied in
`useSpokenScroll`'s self-heal rAF pass (so it survives re-renders); the active spoken
sentence overrides it (CSS `animation:none`). **Audio gate:** a jump to a non-zero
sentence (tap / scrub-release) only starts audio once that sentence's start is known
with certainty — else it stays pending (pinned + breathing) until alignment lands;
sentence 0 (clip start) and sequential playback are exempt, and a 65s resolver ceiling
falls back to the estimate so it never hangs. **Estimate-only mode is unchanged** (no
breathing; seeks land on the estimate). **Realtime streaming delivery:** the browser
mints a short-lived Supabase JWT (`GET /api/realtime/token` → `setAuth`) so the
incremental `alignment_ready` rows pass RLS (a `SECURITY DEFINER` owner check —
migration `*_alignment_ready_jwt_rls`) and arrive live; the bounded poll in
`useAlignment` stays the reliable floor. Operator-gated: needs SM `SUPABASE_JWT_SECRET`
+ `TF_VAR_enable_realtime_alignment=true`. **Test toggle:** the build-time
`NEXT_PUBLIC_ALIGNMENT_ENABLED` is OFF in CI; alignment-on e2e (`sentence-refine-breathe.spec.ts`)
opts in via a `test-alignment=1` cookie (mirrors the `test-worker` cookie pattern) so
estimate-mode specs are untouched.

**Gapless queue playback (background-audio fix).** For the **whole MediaSource
family** — real `MediaSource` (Android/desktop Chrome) **and** iOS 17.1+
`ManagedMediaSource` — the engine is **gapless**: ONE `MediaSource` + ONE
`SourceBuffer` in `'sequence'` mode for the WHOLE queue, with every clip appended
onto it (`engine.setQueue(tracks, startIndex)`). Because audio never stops between
clips, the OS never freezes the backgrounded page / drops audio focus — which is
what previously killed a locked-screen queue after 2–3 clips (the old per-clip
rebuild left a silent gap). The engine reports clip boundaries via `onTrackChange`
(→ reducer `TRACK_CHANGED`) so `currentIndex`/highlight stay in sync with no
reload; user next/prev/tap `goTo()`s within the buffered timeline (rebuilds only
if the target clip isn't buffered yet). Time/seek are mapped back to **per-clip**
so the scrubber is unchanged. The serial append warms the next `WARM_AHEAD`
(3) clips in **parallel** (`warmAhead`) so a cache MISS doesn't underrun the
buffer — without it, the TTS route streams cold synthesis at ~1x and the buffer
never gets ahead of the playhead, which stopped iOS background playback on
uncached clips. On iOS the element sets `disableRemotePlayback` so
ManagedMediaSource opens. Only clients with **no MSE at all** (iOS < 17.1) use the
native per-clip path (`engine.load`, advanced by the reducer's `ENDED`). So the
engine is now just **two** strategies: `gapless` (any MSE) vs native.
Note: real background/lock-screen behavior is device-only (not reproducible in CI
— CDP page-freeze is a no-op, Playwright WebKit ≠ Safari); CI asserts the no-gap
*invariant* (the "Background-audio continuity" describe in
`tests/integration/ui/audio-playback.spec.ts`) + the gapless contract for both
MediaSource and ManagedMediaSource (`audio-engine-gapless.test.ts`).

**Audio is AAC-LC in fragmented MP4** (`audio/mp4; codecs="mp4a.40.2"`) — the one
format that streams on **iOS 17.1+ (ManagedMediaSource)** *and* Android
(MediaSource) *and* plays in a native `<audio>`. The engine picks
`MediaSource ?? ManagedMediaSource` (iOS exposes only the latter; sets
`disableRemotePlayback`); anything without MSE falls back to native `<audio>`,
which requests `&buffered=1` so the route serves a complete, `Content-Length`'d,
**Range (206)** response (iOS native can't play a chunked stream). The encoder is
a **vendored WASM build of `vo-aacenc` (Apache-2.0)** — pure WASM, no native
binary, built with emscripten `ENVIRONMENT=web` (the node glue's `createRequire`
breaks under webpack). MP3/lamejs is gone.

For server-side HTML sanitization use **`sanitize-html`** (pure JS, no DOM). To parse
HTML metadata without a DOM, extend `fetch-meta.ts` with regex. Browser-only code
may use `dompurify` (it has a real `window` there).

To verify after changes: `npx vitest run tests/unit/no-jsdom-in-src.test.ts`, or check
Vercel runtime logs for `ERR_REQUIRE_ESM`.

## Prefer CLI tools over MCP servers

When both a CLI and an MCP server are available, **use the CLI first**. CLIs return complete output, are pre-approved in the allow list, and have no billing implications. Fall back to the MCP only for operations the CLI cannot do.

| Service | Prefer | MCP fallback only for |
|---|---|---|
| Vercel | `vercel logs <url> --json`, `vercel inspect <id>` | cross-project queries |
| Supabase | `supabase db query`, `supabase status`, `supabase logs` | org-level operations |
| Google Cloud | `gcloud`, `gsutil` | complex resource graph queries |
| GitHub | `gh pr list`, `gh pr view`, `gh issue list` | — |

Deployment and traffic-mutating commands (`vercel deploy`, `vercel --prod`, etc.) are denied and require human approval regardless of whether you use CLI or MCP.

## Running shell commands

The VM permission system does **prefix matching on the full command string**.

**Preferred — pass configuration as script flags:**

```bash
npm run test -- --grep "auth"
node scripts/seed.js --env staging
```

**When env vars are unavoidable**, export on a separate line:

```bash
# Good
export NODE_ENV=test
npm run test

# Avoid — matched as NODE_ENV=…, not npm, will prompt
NODE_ENV=test npm run test
```

**Leading variable captures** have the same issue:

```bash
# Good
TOKEN=ya29.a0AQvPyIP8AIYoxdtzZAUvxra5fr5CHYnBTMr-K1KlouRs8g1JC0YZ58b-akZmNGT6sClmow2xC63k4eqd-Qg5pAqeqb82UODjpuZG62wHWYod8HTITPjZIMJ2nNfozG7KB0jotIuSRv8DErx4sQbrq-9q5c_CZWb5w8Bykzg9Sbd3x6iXDNcxbSJUlk5R8ocWwCEXGGm2CpYvZQaCgYKAZkSARUSFQHGX2Miidm562vcrRF1bevIMVZ0mQ0213
curl -H "Authorization: Bearer " …

# Avoid — matched as TOKEN=…, will prompt
TOKEN=ya29.a0AQvPyIP8AIYoxdtzZAUvxra5fr5CHYnBTMr-K1KlouRs8g1JC0YZ58b-akZmNGT6sClmow2xC63k4eqd-Qg5pAqeqb82UODjpuZG62wHWYod8HTITPjZIMJ2nNfozG7KB0jotIuSRv8DErx4sQbrq-9q5c_CZWb5w8Bykzg9Sbd3x6iXDNcxbSJUlk5R8ocWwCEXGGm2CpYvZQaCgYKAZkSARUSFQHGX2Miidm562vcrRF1bevIMVZ0mQ0213 && curl …
```

**Piped commands** are fine — permission is determined by the first command:

```bash
gcloud auth print-access-token | jq .   # matched as gcloud:* ✓
```
