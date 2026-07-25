---
name: project-customer-journey
description: "Owner's VERBATIM customer-journey definitions (activity/engagement segments, payment-status machine, subscription tiers demo/free/trial/full) + the confirmed rulings and PostHog event taxonomy; full spec in docs/customer-journey.md"
metadata:
  type: project
---

Canonical customer-journey definitions for the Atrium reader (drives journey
instrumentation + Stripe payments). Full spec + dashboards: `docs/customer-journey.md`.
Extends [[project-posthog-analytics]] and [[project-listening-engagement]].

**Owner definitions (VERBATIM — source of truth):**
- **user activity:** save, open, listen, share, delete, archive, settings change,
  reorder etc. — any change in persisted app state, or content consumption.
- **meaningful actions:** save, share, listen.
- **cold user:** logged in, no meaningful actions.
- **interested user:** ≥1 meaningful action, resets after churn.
- **engaged user:** ≥1 session with >2 min of listening time. resets after churn.
  sample onboarding passage doesn't count.
- **churned users:** 30d with no meaningful actions.
- **payment status:** "acquired" (CC on file), "regular" (after first payment + during
  continuous payment), "failure" (failed payments), "unsubscribed", "gift" (== regular
  for effect, separate for reporting). existing users grandfathered as "gift".
- **acquired user** = payment status acquired; **paying customer** = regular;
  **lost customer** = unsubscribed.
- **Subscriptions:** start at **demo** (all features). 24h after first engagement
  (2+min listen) → **free**. Next session after demo ends → popup *"Enjoyed the demo?
  Add your payment information to continue with a free 2 weeks trial."* (dismiss/subscribe).
  **free** = TTS disabled, no mini player, no refine (ideally don't even load those
  client components). **trial** = all sessions between payment status=acquired and first
  payment or trial_end (whichever first). trial_end = signup_timestamp + trial_duration;
  save trial_duration per user, default 2w. At start of ALL free sessions show popup
  *"Your trial has ended. We hope you've enjoyed the app so far. For access to all
  features please consider subscribing."* (dismiss/subscribe) — also on Play/Refine
  attempt. **full** = paying customers.

**Confirmed rulings (owner, this project — supplement the verbatim; ruling wins on conflict):**
- **listen** meaningful action ⇒ NEW `listen.started` event on ground-truth engine
  `playing` for any (non-sample) passage (today's `snippet.played` doesn't fire on the
  reading-view Listen path → undercounts).
- **engaged "session" = per-passage reading session** (2 min on ONE passage in a sitting;
  hooks `reading-session.ts`), sample excluded.
- **trial anchored to CARD-ADD**: `trial_ends_at = acquired_at + trial_duration` (Stripe
  `trial_period_days`), NOT signup+2w. trial_duration still stored per user, default 2w.
- **free has TWO sub-states, different copy**: demo-expired-never-trialed → demo-ended
  popup; genuinely-trial-ended → "Your trial has ended". Never show trial-ended copy to
  someone who never trialed.
- **failure (past_due/unpaid) keeps FULL access during dunning grace**; drop to free only
  when Stripe finally cancels/unpaid.
- **Stripe status → payment_status**: trialing(pre-pay)→acquired, active→regular,
  past_due/unpaid→failure, canceled→unsubscribed; initial(no card)→`none`; existing→gift.
- **unsubscribe**: paying (regular/gift) → cancel_at_period_end, keep full to cycle end;
  trialing/non-paying (acquired, no payment) → immediate free. One confirm dialog only.
- **demo→free 24h timer** needs a server-known engagement time → client posts a one-time
  idempotent beacon on first non-sample 2-min listen; server stamps `first_engagement_at`
  (same trigger emits `user.engaged`).
- **Instrument ALL activity now** (delete/archive/reorder/settings-change), even though
  core segments key on meaningful actions only.

**Architecture:** subscription tier (demo/free/trial/full) is **DERIVED** by one pure
fn used client+server (no stored tier column — avoids drift). Stored primitives on
`users`: payment_status, first_engagement_at, trial_ends_at, trial_duration,
stripe_customer_id, stripe_subscription_id. Segments = rolling-30d PostHog behavioral
cohorts (the 30d window IS "resets after churn") + mirrored person props
(payment_status/subscription/lifecycle_segment via `$set`). New product events promoted
via the `PRODUCT_ANALYTICS_EVENTS` Set in `src/lib/telemetry.ts`.

**Ship order:** PR1 docs+memory+Phase-1 instrumentation (#227, no migration) → PR2 users
subscription-columns migration (#228, separate, merged to prod FIRST) → PR3 terraform Stripe
env wiring (#229: STRIPE_PROD_*→production, STRIPE_SANDBOX_*→preview/dev, SM-sourced,
enable_stripe flag) → PR4 payments feature (#230, DRAFT, stacks on #227+#228). Stripe
products: PROD `<stripe-live-product-id>`, SANDBOX `<stripe-sandbox-product-id>` — pick by env; a
price already exists on each — read via API.

**Implementation (PR #230):**
- Tier is DERIVED by `src/lib/subscription.ts` `deriveSubscription(primitives, now)` +
  `canUseAudio`/`canRefine` (free is the ONLY gated tier). `stripe-status.ts` maps Stripe
  status→payment_status + reduces subscription.* events; `stripe-config.ts` picks the
  product by KEY MODE (sk_live_ vs sk_test_) — no per-env product var. `stripe.ts` is a
  server client, INERT without STRIPE_SECRET_KEY (like push.ts). `paywall.ts` = verbatim copy.
- Routes: `/api/stripe/{webhook,checkout,unsubscribe}` + `/api/engagement` (idempotent
  first_engagement_at beacon, fired by reading-session when user.engaged lands) +
  `/api/subscription` (status). Webhook is PUBLIC (signature-verified), NOT withLogging
  (needs raw body). TTS + refine routes 403 free (getUserSubscription in subscription-access.ts).
- Client: `SubscriptionProvider` (root layout, server-seeded via getUserSubscription in the
  async layout; between VoiceProvider and PlayerProvider so MiniPlayer can read it),
  `PaywallModal`, requireAccess() gates SnippetView play/continue/restart/refine.
  Settings→Subscription section (after Profile). Session paywall shows once/session
  (sessionStorage), demo_ended once (localStorage).
- Events: client subscription.demo_ended/paywall_shown/checkout_started (allowlist);
  server payment.acquired/regular/failure/unsubscribed (telemetry-server, keyed on
  google_id = the SAME id the client identifies with — session.user.id IS the google_id,
  NOT the internal UUID; see auth.config.ts token.sub).
- GOTCHAS: (1) `session.user.id` = google_id (all db fns take googleId). (2) Do NOT
  `import "server-only"` — the pkg is NOT installed here; the repo documents server-only in
  COMMENTS only (importing it breaks vitest suites that load the route). (3) DISABLE_AUTH
  test users default to payment_status='none' → tier demo → audio ON, so existing UI audio
  specs pass; a subscription spec that sets payment_status MUST restore it in afterEach or it
  leaks 'free' onto the shared worker user. (4) migration constraint: use an idempotent DO
  block (NOT drop-then-add) or the backward-compat guard fails.
- CI webhook routing: `.github/workflows/stripe-webhook-e2e.yml` forwards SANDBOX webhooks to
  the RUNNER's localhost via `stripe listen --forward` (whsec from `stripe listen
  --print-secret` = the server's STRIPE_WEBHOOK_SECRET), drives a real trial sub, asserts
  payment_status→acquired. Gated on repo var STRIPE_E2E_ENABLED + secrets.STRIPE_SANDBOX_SECRET_KEY.
  KEY FINDING: per-branch LIVE preview webhook delivery is impractical (Vercel deployment
  protection + registered-endpoint whsec can't match the preview's build-time secret + no
  persistent `stripe listen` host in ephemeral CI) → manual preview testing uses ONE stable
  sandbox endpoint (preview.atriumreader.com) signed with STRIPE_SANDBOX_WEBHOOK_SECRET.
  My Stripe access = restricted agent tokens STRIPE_AGENT_SANDBOX_TOKEN (full sandbox) /
  STRIPE_AGENT_PROD_TOKEN (read-only prod); raw STRIPE_PROD_* keys are blocked from workers.
</content>

**PREVIEW WEBHOOK RELAY (PRs #236 table + #237 fn):** how preview E2E payment testing
works. Per-branch Stripe endpoints CAN'T work — each endpoint has its own signing
secret, which can't match a preview's build-time STRIPE_WEBHOOK_SECRET. SOLUTION: ONE
stable sandbox Stripe endpoint → a Supabase Edge Function relay
(`supabase/functions/stripe-webhook-relay`, Deno) that verifies the sig then forwards
the RAW body + original Stripe-Signature to every live `stripe_webhook_targets(url,
expires_at)` row UNCHANGED — sig re-validates everywhere because all previews share
that one endpoint's secret (= STRIPE_SANDBOX_WEBHOOK_SECRET). KEY INSIGHT: Stripe signs
the PAYLOAD not the URL, so a byte-identical forward validates at any destination.
Returns 200 to Stripe regardless (no retry storm). Previews self-register their
bypass-embedded alias + 14d TTL via `stripe-preview-register.yml` (push=upsert,
PR-close=delete; TTL self-cleans); `functions-deploy.yml` auto-deploys the relay on
main. Fan-out is safe: previews share the PROD DB (test@test.com DISABLE_AUTH acct),
handler idempotent by stripe_customer_id, unknown-customer events → applySubscriptionPatch
null. Gated: repo var STRIPE_PREVIEW_RELAY_ENABLED + GH secret VERCEL_PROTECTION_BYPASS.
Operator: `supabase secrets set STRIPE_SANDBOX_WEBHOOK_SECRET`, repoint the test-mode
Stripe endpoint at the relay URL + add customer.subscription.*/checkout.session.completed
events (it only had invoice.* subset). tsconfig excludes supabase/functions (Deno).
CI-LOCAL E2E (stripe-webhook-e2e.yml) is the OTHER target — forwards to the runner's
localhost via `stripe listen`, gated on STRIPE_E2E_ENABLED. GOTCHA: Vercel REJECTS a
sensitive env var targeting `development` (BAD_REQUEST) — sandbox Stripe vars are
`preview`-only (fixed in #235).
