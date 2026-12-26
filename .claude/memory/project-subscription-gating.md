---
name: project-subscription-gating
description: "Free-tier audio gating: where the real choke points are (client staging gate, not the server 403), and the cache-bypass layers found in pairwise testing"
metadata: 
  node_type: memory
  type: project
  originSessionId: ebf7a231-cd62-4d6f-995f-70af7ecaa36f
---

Free-tier ("no TTS") enforcement has THREE layers, and only one client choke point
(found via pairwise J2, 2026-07-20, fixed `8d4025f` on test/integration-pairwise):

- **Server 403** (`canUseAudio` in the TTS route) is NOT sufficient: TTS responses ship
  `Cache-Control: private, max-age=31536000, immutable` (tts-http.ts), so any clip a
  user played while entitled replays from the BROWSER HTTP cache for a year without a
  server round-trip. The SW additionally serves DOWNLOADED passages' audio cache-first
  (public/sw.js, offline-by-design).
- **Client gate** = `requireAccess("play"/"refine")` in SnippetView (Listen/Continue/
  restart/Refine) + `canPlay` on the resume-point queue STAGING effect. Staging was the
  hole: it fetched clips ungated and surfaced the docked **MiniPlayer, which has NO
  subscription awareness of its own** — its play/scrub paths call play() directly. The
  invariant: **no staging → no docked player → no ungated play.** If a new play entry
  point is ever added (home-card play, queue-from-inbox…), it MUST call requireAccess.
- **Tier is load-time-seeded** (`SubscriptionProvider` useState(initial), never re-derived
  mid-session): expiry does not interrupt in-flight playback until next page load —
  owner-accepted v1 behavior. Paywall popup: once per TAB session (sessionStorage
  `paywall.session.shown`); `subscription.demo_ended` once per browser profile
  (localStorage) — incognito re-emits both. No `paywall_shown{trigger:play}` in events
  while a user "plays anyway" = the ungated-path signature.

**Trial + dunning rules (2026-07-20, bugs #5/#6 on the pairwise campaign):** ONE trial per
user — checkout grants `trial_period_days` only when `payment_status='none'` (returning
`unsubscribed` users charge immediately via the trial-0 omit path); nothing else tracks
trial consumption, so any new checkout entry point must preserve this gate. Dunning
recovery = Settings "Update card" → `POST /api/stripe/portal` → hosted Billing Portal
(the sandbox's DEFAULT portal config works out of the box — no dashboard step was needed;
LIVE mode needs the config saved once, operator step). Sandbox price is the configured subscription price.

**Account deletion cancels the sub (bug #7):** `DELETE /api/account` immediately cancels a
live sub (acquired/regular/failure) BEFORE `deleteAccount` — previously the sub billed
forever (renewal webhooks hit `stripe.webhook_no_user`, silently ACKed). Cancel failure
logs `stripe.cancel_on_delete_failed` but never blocks deletion (the legal right wins).
Any out-of-band user-row delete (test resets!) must cancel the sandbox sub too, or it
orphans. Ops: pre-launch, sweep Stripe for subs whose customer matches no users row.
