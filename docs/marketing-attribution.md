# Marketing attribution: utm / ref / promo codes

The canonical inbound link:

```
https://atrm.app/i/xpto?utm_source=ref&ref=xxxxxxx&code=welcome
```

opens shared passage `xpto` in the recipient's inbox after login, persisting the
attribution — `utm_source`, `referred_by_id` (resolved from `ref`) — and applying
the promo behind `code` if it's live.

## Capture flow

1. **Domains**: `atrm.app` / `atriumreader.app` 308 to `atriumreader.com`
   (query preserved); the apex forwards `/i/*`, `/p/*`, `/inbox`, `/passages/*`
   into `/app` — short links never need `/app`.
2. **Proxy** (`src/proxy.ts`, Next's renamed middleware): any app request
   carrying `utm_*` / `ref` / `code` gets them stashed in the `atrium_attr`
   cookie (30 days, httpOnly, **last touch wins**), and anonymous hits on
   protected pages are redirected to `/login?callbackUrl=<path+query>` so the
   deep-link target survives the OAuth round-trip. Landing-page visits are
   covered by a CTA param-forwarder in `landing/analytics.js` (apex requests
   never reach the app proxy).
3. **Signup persistence** (`src/lib/attribution-server.ts`, via
   `provisionUser`'s new-user branch — signup-only, existing users are never
   retro-attributed):
   - `utm_source/medium/campaign/term/content` → same-named `users` columns,
     `attributed_at` stamped.
   - `ref` → `users.signup_ref_code` + `referred_by_id` via `referral_codes`.
   - `code` → `users.promo_code_used` (always recorded, even for dead codes) +,
     when the promo is live, `signup_promo_id` and the duration overrides below.
     Liveness = code+promo not disabled, not expired, under `max_redemptions` —
     enforced by an atomic `redeemed_count` increment.
4. **Analytics**: server events `user.attributed` (with `$set` person props:
   utm/ref/promo) and `attribution.touch` (a returning user's attributed visit);
   client event `share.link_denied` when an `/i/<short>` link isn't yours.

## Promo model (promos / promo_codes / referral_codes)

- **N codes → 1 promo** — design the promo once, mint as many codes as channels.
- `demo_duration_days`: overrides the demo window (still anchored to FIRST
  ENGAGEMENT — a "30-day demo" is 30 days of real use). Null keeps the default
  24h-post-engagement window (`deriveSubscription`, `src/lib/subscription.ts`).
- `trial_duration_days`: written to `users.trial_duration_days` and passed to
  Stripe checkout as `trial_period_days`. **0 = no trial**: checkout omits the
  field (Stripe rejects `0`), so adding a card charges immediately — "demo 30d,
  then card AND payment required".
- Expiry: `expires_at` (time) and/or `max_redemptions` (count); `disabled` is
  the kill switch. None of them affect already-attributed users.

Administration is a prompt away: the **`/promo-admin` skill**
(`.claude/skills/promo-admin/SKILL.md`) creates/disables promos, codes and refs
and runs signup reports — against the local stack, or prod once the operator
grants Secret Manager access to `DATABASE_URL`.

## Share deep links (`/i/<short>`)

Every share mints a `short_id` (`shares.short_id`, nanoid-7). For ADDRESSED
(email) shares, `/i/<short>` is **recipient-only**: the addressed account gets
the passage (its materialized inbox row — see the sharing section in
AGENTS.md); anyone else sees a "Passage not found" dialog (identical copy for
every failure reason, so links can't be probed) and lands on home.
`/p/<short>` is the same idea for a user's own passages
(`snippets.short_id`/`items.short_id`).

**Copy link** (ShareSheet) is the deliberate exception: it mints a claimable
TEMPLATE share (`status='link'`, addressed to nobody) and copies
`atrm.app/i/<short>?utm_source=share&utm_medium=copy_link&ref=<code>`. Any
signed-in opener claims their own copy (multi-claim, idempotent per user); a
signed-out opener rides the normal capture → login → claim flow, so signups a
copied link drives attribute to the sharer. The `ref` is the sharer's
referral code, lazily minted into `referral_codes` on first copy —
`utm_source=share` separates these from operator marketing links
(`utm_source=ref`).
