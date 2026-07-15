# Customer journey — definitions, segments, and instrumentation

This is the canonical product definition of the customer journey: the activity/
engagement segments, the payment-status machine, and the subscription tiers, plus
the PostHog instrumentation that makes every segment queryable for funnel and cohort
dashboards.

The owner's definitions are reproduced **verbatim** in the first section (the source
of truth). The sections after it record the rulings made where the definitions had
gaps or contradictions when cross-checked against the app, and the concrete event
taxonomy that implements them.

---

## 1. Owner definitions (verbatim — source of truth)

> **user activity:** save, open, listen, share, delete, archive, settings change,
> reorder etc. essentially any change in persisted app state, or content consumption
>
> **meaningful actions:** save, share, listen
>
> **cold user:** logged in, no meaningful actions
>
> **interested user:** at least one meaningful action, resets after churn
>
> **engaged user:** at least one session with more than 2 min of listening time.
> resets after churn. sample onboarding passage doesn't count.
>
> **churned users:** 30d with no meaningful actions.
>
> **payment status:** "acquired" for CC on file, "regular" after first payment and
> during continuous payment. "failure" on failed payments, "unsubscribed" and "gift",
> which has the same effect as "regular" except for reporting. existing users get
> grandfathered in as "gift".
>
> **acquired user:** payment status = "acquired"
>
> **paying customer:** payment status = regular
>
> **lost customer:** payment status = unsubscribed
>
> ### Subscriptions
>
> user starts at subscription = demo. access to all features. 24hrs after the first
> engagement (2+ min listen), the user is downgraded to "free".
>
> next session after the demo ends:
>
> "Enjoyed the demo? Add your payment information to continue with a free 2 weeks trial."
>
> dismiss / subscribe
>
> **free:** TTS disabled. no mini player. no refine. it would be ideal to not load the
> related player / tts components on the client so that users can't hack around this
> and e.g. listen to downloaded / cached passages — but this is nice to have.
>
> **trial:** all sessions between payment status = acquired and first successful payment
> or trial_end, whichever comes first.
>
> trial_end = signup_timestamp + trial_duration
>
> save trial_duration per user. start with 2w for all users.
>
> at the start of all sessions when the user is in free, show the following popup:
>
> "Your trial has ended. We hope you've enjoyed the app so far. For access to all
> features please consider subscribing."
>
> dismiss / subscribe
>
> also show it if the user tries to Play or Refine a Passage.
>
> subscription = full for paying customers.

---

## 2. Rulings (where the definitions needed a human call)

These resolve contradictions/edge cases found when cross-checking the definitions
against the app. They **supplement** the verbatim definitions above; where a ruling
differs from the literal wording, the ruling wins for implementation.

| # | Question | Ruling |
|---|----------|--------|
| A | What counts as the "listen" meaningful action? (No non-sample ground-truth listen event exists today — `snippet.played` doesn't fire on the reading-view Listen path.) | Add a canonical **`listen.started`** event on ground-truth engine `playing`, for any passage. |
| B | "engaged = ≥1 session with >2 min listening" — what is a "session"? | **Per-passage reading session.** 2 min of listening on a single passage in one sitting qualifies (hooks the existing `reading-session.ts` stopwatch). Sample passage excluded. |
| C | `trial_end = signup + trial_duration` gives a late card-adder no trial, contradicting the "free 2 weeks trial" promise. | **Anchor the trial to card-add: `trial_ends_at = acquired_at + trial_duration`** (Stripe-native `trial_period_days`). Overrides the literal `signup + trial_duration`. `trial_duration` is still stored per user, default 2 weeks. |
| D | "free" is reached two ways (demo expired / trial ended). Which popup does a demo-expired-never-trialed user see? | **Two free sub-states, different copy.** Demo-expired-never-trialed keeps the demo-ended popup ("Enjoyed the demo? …free 2-week trial"); only genuinely trial-ended users see "Your trial has ended." |
| E | What access does a `failure` (past_due/unpaid) user have during Stripe's dunning window? | **Keep full access during the grace/retry window.** Drop to free only when Stripe finally cancels (→ unsubscribed) or marks unpaid. |
| F | Stripe status → payment_status mapping. | `trialing` (pre-payment) → **acquired**; `active` → **regular**; `past_due`/`unpaid` → **failure**; `canceled` → **unsubscribed**. Initial (no card) → **`none`**; existing users grandfathered → **gift**. |
| G | Unsubscribe: "paying users keep access to cycle end; demo users downgraded immediately." | "demo users" here = **trialing/non-paying subscribers** (payment_status = acquired, no payment yet): cancel = immediate free. Paying (regular/gift): `cancel_at_period_end`, keep full until period end. |
| H | The demo→free 24h timer needs a server-known engagement time (engagement is client-measured). | Client posts a **one-time idempotent beacon** on the first non-sample 2-min listen; the server stamps `first_engagement_at`. Same trigger emits the `user.engaged` PostHog milestone. |
| I | Instrument the non-meaningful activity (delete/archive/reorder/settings-change)? | **Yes — instrument all activity now** so the full journey is queryable, even though the core segments key on meaningful actions only. |

**Derived-not-stored:** the `subscription` tier (demo/free/trial/full) is **derived**
from stored primitives via one pure function used on both client and server — it is not
a stored column that can drift. Stored primitives: `payment_status`,
`first_engagement_at`, `trial_ends_at`, `trial_duration`, `stripe_customer_id`,
`stripe_subscription_id`.

---

## 3. State machines

### 3.1 Subscription tier (derived)

```
                    ┌────────────────────────── full ◄────────────────┐
                    │                        (regular | gift)          │
   signup           │ first payment                                    │ payment ok
     │              │                                                  │
     ▼   engage(2m) + 24h      add card         trial_ends_at /        │
   demo ───────────────► free ──────────► trial ──────────────────► (full)
   (all      (demo-expired,   acquired    (acquired,                failure keeps
   features) never trialed)               pre-payment)              full during grace
                    ▲                        │
                    │  trial ended, no pay   │  cancel while trialing (immediate)
                    └────────────────────────┘
```

- **demo** — new user, all features. Ends 24h after `first_engagement_at`.
- **free** — TTS disabled, no mini player, no refine. Two sub-states:
  - `free (demo-expired, never trialed)` → demo-ended popup.
  - `free (trial-ended)` → trial-ended popup.
- **trial** — `payment_status = acquired`, before first payment, `now < trial_ends_at`.
- **full** — `payment_status ∈ {regular, gift}`, OR `failure` during dunning grace.

### 3.2 Payment status

```
 none ──add card──► acquired ──first payment──► regular ⇄ failure
   ▲                   │                           │  (grace: keep full)
   │                   │ cancel (immediate free)   │
   │                   ▼                           ▼
   └──────────────── unsubscribed ◄────── cancel / dunning exhausted

 gift  (grandfathered existing users; == regular for access, separate for reporting)
```

---

## 4. Segments → PostHog cohorts

Segments are **rolling-30-day behavioral cohorts** — the 30-day window *is* the
"resets after churn" semantics (churn = 30d with no meaningful action).

| Segment | PostHog cohort definition |
|---------|---------------------------|
| **cold** | Completed sign-in (has `app.launched`) AND did **not** perform any of `link.saved`, `snippet.saved`, `share.sent`, `listen.started` in the last 30 days. |
| **interested** | Performed ≥1 of `link.saved` / `snippet.saved` / `share.sent` / `listen.started` in the last 30 days. |
| **engaged** | Performed `user.engaged` in the last 30 days. |
| **churned** | Performed no meaningful action (`link.saved`/`snippet.saved`/`share.sent`/`listen.started`) in the last 30 days (i.e. the complement of interested, among signed-in users). |
| **acquired** | Person property `payment_status = acquired`. |
| **paying customer** | Person property `payment_status = regular`. |
| **lost customer** | Person property `payment_status = unsubscribed`. |

Person properties `payment_status`, `subscription`, and `lifecycle_segment` are also
mirrored onto the PostHog person (via `$set`) so dashboards can filter by property in
addition to the behavioral cohorts above.

---

## 5. Event taxonomy (PostHog product analytics)

Every event carries only bounded primitives (ids / counts / flags / timings) — never
passage text or PII. Distinct id is the internal user UUID.

### Meaningful actions
| Event | When | Key props |
|-------|------|-----------|
| `link.saved` | a link is saved | — |
| `snippet.saved` | a passage is saved | — |
| `share.sent` | a share is sent | — |
| `listen.started` | **NEW** — engine `playing` for a non-sample passage (once per reading session) | `snippet_id` |

### Engagement
| Event | When | Key props |
|-------|------|-----------|
| `user.engaged` | **NEW** — a non-sample reading session crosses 2 min of listening (once per session) | `snippet_id`, `listened_ms` |
| `reading.engagement` | per-passage listened/visible deltas (existing) | `snippet_id`, `sample`, `listened_ms`, `page_visible_ms`, `reason` |
| `sample.opened` / `sample.listened` | sample-passage funnel (existing) | `snippet_id` |
| `reader.opened` / `reading.completed` | reading funnel (existing) | `source` / `tracks` |

### Other activity (ruling I)
| Event | When | Key props |
|-------|------|-----------|
| `content.deleted` | **NEW** — a link/snippet is deleted | `kind` (link\|snippet) |
| `content.archived` | **NEW** — a link/snippet is archived | `kind` |
| `content.reordered` | **NEW** — collection/snippet reorder persisted | `kind` |
| `settings.changed` | **NEW** — a settings value changed | `setting` (voice\|display\|gaps\|links) — notification prefs keep their dedicated `notif.settings.saved` |

### Payment lifecycle (Phase 2 — funnel through acquired → regular)

**Client** (`trackEvent`, in the allowlist):
| Event | When | Key props |
|-------|------|-----------|
| `subscription.demo_ended` | demo → free downgrade detected at a session start | — |
| `subscription.paywall_shown` | demo-ended / trial-ended popup shown | `kind` (demo\|trial), `trigger` (session\|play\|refine) |
| `subscription.checkout_started` | user tapped Subscribe (→ Stripe Checkout) | `kind` |

**Server** (`telemetry-server.ts` / posthog-node, keyed on the user's `google_id` — the
same distinct id the client identifies with — so the transitions join the client funnel
on one person; ad-blocker-proof). Emitted from the Stripe webhook on a real status change:
| Event | Transition |
|-------|-----------|
| `payment.acquired` | → acquired (trial started; Stripe `trialing`) |
| `payment.regular` | → regular (first/continued payment; `active`) |
| `payment.failure` | → failure (`past_due`/`unpaid`) |
| `payment.unsubscribed` | → unsubscribed (`canceled`) |

Each carries `from` (the previous payment_status). "Trial ended without payment" is
observable as `payment.acquired → payment.regular` (paid) or `→ payment.failure` (failed),
so there's no separate `trial.ended` event.

---

## 6. Building the dashboards

**Acquisition/monetization funnel** (Insights → Funnel):
`app.launched` → `listen.started` → `user.engaged` → `subscription.demo_ended` →
`subscription.paywall_shown` → `subscription.checkout_started` → `payment.acquired` →
`payment.regular`.

**Activation funnel** (new-user):
`app.launched` → (`snippet.saved` OR `link.saved`) → `listen.started` → `user.engaged`.

**Sample-listen conversion** (existing): `sample.opened` → `sample.listened`.

**Cohorts** (People → Cohorts): create the seven cohorts in §4. The four segment
cohorts (cold/interested/engaged/churned) are behavioral with a 30-day window; the
three payment cohorts are person-property filters.

**Retention/engagement trends:** `sum(listened_ms)` from `reading.engagement` (filter
`sample = false`) gives listening minutes; break down by the segment cohorts.

See [`project-posthog-analytics`](../ (memory)) conventions: the allowlist Set in
`src/lib/telemetry.ts` is the single gate that promotes an event to PostHog.

---

## 7. Stripe products (Phase 2)

The subscription uses a per-environment Stripe product (a price already exists on each;
read the price id off the product via the Stripe API rather than hard-coding it):

| Environment | Stripe mode | Product id |
|-------------|-------------|------------|
| production | live | `<stripe-live-product-id>` |
| preview / development | sandbox | `<stripe-sandbox-product-id>` |

Keys are already in GCP Secret Manager / GH Actions as `STRIPE_PROD_PUBLISHABLE_KEY`,
`STRIPE_PROD_SECRET_KEY` (production) and `STRIPE_SANDBOX_PUBLISHABLE_KEY`,
`STRIPE_SANDBOX_SECRET_KEY` (preview/dev). Terraform maps each pair to the matching
Vercel environment (same SM-sourced pattern as the other secrets).

### Webhook routing

The webhook route is `POST /app/api/stripe/webhook` (basePath `/app`; Stripe must
POST the `/app`-prefixed URL directly — the apex 308-redirects and Stripe doesn't
follow redirects). Two delivery targets:

1. **CI automated E2E → the runner's localhost** (`.github/workflows/stripe-webhook-e2e.yml`).
   `stripe listen --forward-to http://localhost:3000/app/api/stripe/webhook` runs
   inside the job (no Vercel protection wall, no persistent process), drives a real
   trial subscription, and asserts the webhook moved `payment_status` to `acquired`.
   The forwarder's own `whsec` (from `stripe listen --print-secret`) is the server's
   `STRIPE_WEBHOOK_SECRET` for the run. **Gated** on repo var `STRIPE_E2E_ENABLED` +
   `secrets.STRIPE_SANDBOX_SECRET_KEY` (skips otherwise, never blocks a PR).

2. **Preview E2E → a fan-out relay.** Per-branch preview URLs are unstable AND behind
   Vercel deployment protection, and a per-branch Stripe endpoint can't work — each
   endpoint has its OWN signing secret, which can't match a preview's build-time
   `STRIPE_WEBHOOK_SECRET`. So **one stable sandbox Stripe endpoint** points at a
   **relay** (Supabase Edge Function `supabase/functions/stripe-webhook-relay`) that
   verifies the signature then forwards the **raw body + original `Stripe-Signature`**
   to every live preview — unchanged, so the signature still validates everywhere
   (all previews share that one endpoint's secret = `STRIPE_SANDBOX_WEBHOOK_SECRET`).
   - Previews self-register in `stripe_webhook_targets(url, expires_at)`
     (`stripe-preview-register.yml`, on push): their deterministic alias with the
     Vercel protection-bypass baked into the URL, TTL 14d; PR-close deletes it (dead
     previews also age out via the TTL). The relay only forwards to unexpired rows.
   - Fan-out is safe: previews share the prod DB (the `test@test.com` DISABLE_AUTH
     account), the handler is idempotent by `stripe_customer_id`, and unknown-customer
     events are ignored (`applySubscriptionPatch` → null). So test-mode Stripe data
     lands on the prod DB's test account — expected.
   - **Dispatch** from the Stripe test dashboard (Send test webhook) or the CLI
     (`stripe trigger …`) against the sandbox endpoint → relay → all live previews.

   **Operator steps** to turn it on:
   1. Deploy the relay (auto on merge via `functions-deploy.yml`) + set its secret:
      `supabase secrets set STRIPE_SANDBOX_WEBHOOK_SECRET=whsec_… --project-ref <ref>`.
   2. In the Stripe **test** dashboard, point the sandbox endpoint at the relay URL
      (`https://<ref>.functions.supabase.co/stripe-webhook-relay`) and subscribe the
      subscription events (`customer.subscription.*`, `invoice.paid`,
      `invoice.payment_failed`, `checkout.session.completed`) — the current sandbox
      endpoint only has an `invoice.*` subset. Its signing secret must equal the
      `STRIPE_SANDBOX_WEBHOOK_SECRET` set in step 1.
   3. Add GH secret `VERCEL_PROTECTION_BYPASS` (the Vercel project's automation-bypass
      token) and flip repo var `STRIPE_PREVIEW_RELAY_ENABLED=true`.
