---
name: project-attribution-capture
description: "Marketing attribution (PRs #239/#240/#241): proxy cookie captures utm_*/ref/code across OAuth; signup-only persistence; promos/codes/refs model; /passages //inbox //p //i routes + short ids; proxy basePath gotchas"
metadata: 
  node_type: memory
  type: project
  originSessionId: 71acb0c5-9ccf-4a7d-8962-8fa37314405d
---

Marketing-attribution stack (2026-07-16, branch family feat/attribution-*):
canonical link `https://atrm.app/i/<short>?utm_source=ref&ref=<ref>&code=<promo>`.

**Capture:** `src/proxy.ts` (Next 16's renamed middleware — file is `proxy.ts`, the
test util is still exported as `unstable_doesMiddlewareMatch`) stashes utm_*/ref/code
into the `atrium_attr` cookie (30d, httpOnly, LAST touch wins) and login-redirects
anonymous app hits with `callbackUrl=<path+query>` (stripped-form, MCP convention).
Pure logic in `src/lib/attribution.ts` (`decideProxyAction`). **PROXY BASEPATH
GOTCHAS:** matcher entries get basePath-prefixed at build; the wildcard
`/((?!api|_next|.*\\..*).*)` does NOT match `/app` itself — the explicit `"/"`
matcher entry covers it; apex (basePath-less) requests NEVER reach the proxy, so the
landing forwards params on its `/app` CTA links itself (`landing/analytics.js`, first
IIFE — runs on every host, before the prod-only PostHog gate).

**Persistence (signup-only):** signIn callback reads the cookie
(`readAttributionCookie`, lazy next/headers) → `provisionUser(input, attribution)` →
`applySignupAttribution` (`src/lib/attribution-server.ts`): utm_* columns,
`signup_ref_code` + `referred_by_id` (via referral_codes), `promo_code_used` always
recorded + promo applied only if live — the atomic `redeemed_count` increment IS the
liveness gate (disabled/expired/capped codes recorded but not applied). Existing
users NEVER retro-attributed (analytics `attribution.touch` only). PostHog server
events `user.attributed` (+$set person props) / `attribution.touch`; captureServer
now takes an optional 4th `$set` arg.

**Promo model (owner rulings):** promos(name, demo_duration_days null=default,
trial_duration_days 0..N, expires_at, max_redemptions+redeemed_count, disabled);
promo_codes N:1 (code pk, lowercase); referral_codes(code→user_id). Promo demo =
**engagement + N days** (per-user users.demo_duration_days override; default stays
24h). trial=0 ⇒ checkout must OMIT trial_period_days (Stripe rejects 0) → charge at
card-add. `/i/<short>` is **recipient-only** for ADDRESSED shares (non-recipient:
"Passage not found" dialog + PostHog event + redirect home). The one exception
(owner-approved 2026-07-31): Copy-link TEMPLATE shares are claim-by-anyone —
see [[project-copy-link-shares]].

**Routes (PR #241):** `/snippets/*`→`/passages/*`, `/shared`→`/inbox`, shorthands
`/p/:id`, `/i`; apex forwards `/i/* /p/* /inbox /passages/*` into /app (query
preserved) so share links don't need /app. `short_id` nanoid-7 minted at
snippet/item/share create (migration backfilled hex); `getSnippet` accepts uuid OR
short id (branches on shape via `src/lib/short-id.ts isUuid`). Test-sweep gotcha:
route-mock REGEXES (`\/api\/snippets\/`) and `goto("/app/snippets")` (no trailing
slash) escape a naive `/snippets/` sweep — broken TTS mocks present as "audio never
starts".

**Schema (PR #239, one migration `20260716000000_attribution_promos_inbox.sql`):**
also `shared_by_user_id/_name` + `short_id` on snippets/items, `archival_status`
CHECK widened with **'inbox'** (received share → real recipient-owned row),
`shares.inbox_snippet_id/inbox_item_id` linkage, `shares.short_id`. Merge #239
before everything; #240/#241 stacked (see [[feedback-stacked-pr-ci]]).


**Real-auth preview toggle (PR #244):** `TF_VAR_real_auth_preview_branch` (terraform.yml)
names ONE branch whose preview gets a branch-scoped `DISABLE_AUTH=false` Vercel record
(beats the project-wide preview stub; OAuth works via the already-preview-targeted
AUTH_REDIRECT_PROXY_URL + shared AUTH_SECRET). Redeploy the branch's preview after
terraform applies. Sign in ONLY with the designated test account
clovisdebarrosbot@gmail.com — previews share the PROD DB. "" = back to stubbed previews.
