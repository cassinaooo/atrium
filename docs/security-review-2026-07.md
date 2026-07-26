# Security Review — July 2026

Full sweep of the application codebase (API routes, auth/session, Stripe + webhooks,
push/notifications, TTS/audio inputs, DB access + migrations, client storage,
dependencies, CI secrets). Infrastructure/VM hardening was out of scope (tracked
operator-side); infra-adjacent observations are noted below rather than patched.

## Overall posture

The codebase is in good shape. SQL is fully parameterized (`buildSet` is allowlisted),
ownership scoping is consistent across snippets/items/lists/shares, the SSRF fetch pins
DNS and re-validates every redirect hop, markdown is allowlist-sanitized (server
`sanitize-html`, client DOMPurify; `raw_html` is never rendered), the skills path route
is regex + containment guarded, audio cache keys are sha256-only, Stripe checkout/portal
derive the customer id from the session (no IDOR), and the webhook signature verification
is textbook-correct (raw body, verified before parse, secret by env name). No SQL
injection, no XSS, no share IDOR, and no secret material in code or CI workflows.

The real issues clustered in **push endpoints**, **TTS cost controls**, **dependencies**,
and **payment webhook ordering**.

## Findings

| # | Severity | Finding | Location | Status |
|---|----------|---------|----------|--------|
| 1 | High | Vulnerable deps: `@auth/core` (critical — OAuth check-cookie/provider binding + getToken DoS), `undici` (high, on the SSRF path) | `package.json` | **Patched** (in-range `npm audit fix`) |
| 2 | Medium | Push subscription DELETE not scoped to owner → cross-user notification DoS | `push/subscribe/route.ts`, `push-db.ts` | **Patched** |
| 3 | Medium | Whole-snippet TTS sends unbounded text to paid Gemini → cost/DoS | `snippets/[id]/tts/route.ts` | **Patched** |
| 4 | Medium | Preview TTS route has no subscription/tier gate → free-tier TTS bypass | `tts/preview/route.ts` | **Patched** |
| 5 | Medium | Stripe webhook has no idempotency/ordering guard → out-of-order redelivery flips entitlement | `stripe/webhook/route.ts`, `subscription-db.ts` | **Patched** (migration + fix PR chain) |
| 6 | Low | Push POST re-points subscription owner on endpoint conflict | `push-db.ts` | **Noted** (intentional; hardening would leak notification content on shared browsers — see below) |
| 7 | Low | IPv6 link-local SSRF guard incomplete (`fe80::/10`) | `validate-url.ts` | **Patched** |
| 8 | Low | MCP import-token revocation not durable across reconnect | `import-session.ts`, `mcp-connection.ts` | **Patched** |
| 9 | Low | In-process rate limiter is per-instance on serverless | `rate-limit.ts` | **Noted (infra)** — needs a shared store (Redis/Upstash) |
| 10 | Low | Share POST / recipient lookup is an account-existence + name oracle | `shares/route.ts`, `shares/recipient/route.ts` | **Noted** (intentional product behavior; worsened by #9) |
| — | — | `next` 16.2.6 has published advisories (SSRF in rewrites, middleware bypass, cache confusion, DoS, unauthenticated Server Function disclosure); `sharp`/`postcss` ride the same bump | `package.json` (`next`) | **Deferred** — needs a deliberate framework upgrade + full regression pass (exact-pin; breaking `@modelcontextprotocol/sdk`); `next/image` unused, so sharp image CVEs unreachable |

### 1 — Vulnerable dependencies (High) — Patched

`@auth/core ≤0.41.2` (transitive under `next-auth`) carries a **critical**: OAuth `state`/
`nonce`/PKCE check cookies were not bound to the provider that issued them
(GHSA-x445-f3h2-j279), plus a `getToken()` DoS on a malformed Bearer header. `undici`
(a **direct** dep used by `src/lib/ssrf-fetch.ts`) had Set-Cookie header injection and
response-queue poisoning highs. `npm audit fix` (no `--force`) bumps both **within the
declared ranges** — `@auth/core` → 0.41.3, `undici` → 7.x — with no framework change.
The remaining `sharp`/`next`/`postcss` advisories require force-bumping the exactly-pinned
`next`, deferred (see the deferred row).

### 2 — Push DELETE not owner-scoped (Medium) — Patched

`DELETE /api/push/subscribe` deleted `where endpoint = $1` with no `user_id`. An
authenticated user who obtained another user's push endpoint (high-entropy but leakable
via logs / a shared device / MITM) could delete the victim's row, silently disabling
their share notifications. Fix: `deleteOwnPushSubscription(googleId, endpoint)` for the
route; the unscoped delete stays only for the server-side dead-endpoint prune (404/410),
where there is no owner to scope to.

### 3 — Unbounded whole-snippet TTS input (Medium) — Patched

`body_markdown` is uncapped at save (unbounded `text` column), and the whole-snippet
(no `?seg`) TTS branch fed it to paid Gemini synthesis with no cap (`maxDuration=300`).
A user could save a multi-megabyte passage and drive arbitrarily large/expensive Vertex
calls. Fix: cap the whole-snippet branch at 50 000 chars → 413; oversized passages play
per-paragraph (`?seg`, already bounded by the 90s split).

### 4 — Preview TTS not tier-gated (Medium) — Patched

`/api/tts/preview` had auth + a rate limit but no `canUseAudio` gate, so a `free`-tier
user blocked at the snippet route could still run paid synthesis via preview. Fix: the
same `canUseAudio(getUserSubscription(...))` gate on both POST and GET. `canUseAudio`
and `canRefine` are identical (`tier !== "free"`), so legitimate refine-preview for
demo/trial/full users is unaffected.

### 5 — Stripe webhook ordering/idempotency (Medium) — Patched (migration + fix)

`applySubscriptionPatch` was an unconditional last-write-wins UPDATE keyed on
`stripe_customer_id`, with no `event.id` dedup or `event.created` ordering. Not forgeable
(the signature is still required), but Stripe does not guarantee ordering and retries on
non-2xx: a legitimately redelivered/out-of-order `subscription.deleted` landing after a
newer `updated` would wrongly drop a paying user to `free` (or briefly re-grant access).
Fix: a `last_stripe_event_at` column (its own migration PR) + a WHERE guard that ignores
any event whose `created` predates the last applied one. Shipped as a migration-first PR
chain because it touches the schema and payment entitlement.

### 6 — Push POST re-points subscription owner (Low) — Noted (intentional)

`savePushSubscription` upserts `on conflict (endpoint) do update set user_id = excluded`.
Submitting a victim's endpoint re-keys their row (a notification DoS, same secret-endpoint
precondition as #2). The re-point is **intentional and load-bearing** for shared-browser
re-login: when user B logs in on a browser where A subscribed, B's client re-POSTs the
same endpoint and the row must move to B — otherwise A's *notification content* would be
delivered to and decrypted by B's browser (a worse, content-disclosure leak). Removing
the transfer trades a bounded DoS for a real privacy leak, so it is left in place and
documented. Residual risk is gated by endpoint secrecy.

### 7 — IPv6 link-local guard gap (Low) — Patched

`isPrivateIp` matched link-local with `startsWith("fe8")` (fe80–fe8f only); link-local is
`fe80::/10` (fe80–febf). A hostname whose AAAA record resolved into fe9x/feax/febx passed
the SSRF check. Fixed to `/^fe[89ab]/`. Reachable only via a hostname's AAAA record.

### 8 — MCP import-token revocation not durable (Low) — Patched

The import bearer's revocation was only "the user currently has a live MCP connection," so
a token scraped from a transcript within its 30-min TTL revived if the user reconnected
the connector in that window. Fix: bind the token to an `iat` and verify against the
connection **generation** — `isImportConnectionLive` requires a live grant AND that the
connection's earliest grant predates `iat`. Disconnect deletes every `oauth_token` row; a
reconnect's fresh rows all postdate `iat`, so the old token stays dead. No schema change
(uses `oauth_token.created_at`); legacy tokens (no `iat`) fall back to the live-grant
check.

### 9 — In-process rate limiter (Low) — Noted (infra)

`rate-limit.ts` is a module-level `Map`; on Vercel each lambda has its own store, so every
throttle (TTS synth, share-recipient enumeration, import) is multiplied by the instance
count. The file already documents this. Needs a shared store (Redis/Upstash) — an infra
change, not patched here. Tightening this also strengthens #10's enumeration throttle.

### 10 — Recipient existence/name oracle (Low) — Noted

`POST /api/shares` and `GET /api/shares/recipient` reveal whether an email has an account
and the holder's display name. This is intentional (the "Share with [Name]?" confirmation).
Noted; its enumeration throttle is weakened by #9.

## Verified clean (no finding)

SQL injection (all parameterized, `buildSet` allowlisted); IDOR on snippets/items/lists/
shares (all ownership-scoped); share accept/reject and `/i/<short>` deep-link recipient
gating (identical response for not-found/not-recipient/dismissed — no existence leak); XSS
(allowlist sanitizers, `raw_html` never rendered); skills `[...path]` traversal (regex +
containment); audio cache-key traversal (sha256-only); Stripe checkout/portal/unsubscribe
IDOR + price/quantity tampering (session-derived customer, quantity hard-coded); OAuth DCR
public-client posture + redirect handling; VAPID private key (env-name only, never served);
CI workflows (no `pull_request_target`, no secret echoing); client storage (UI flags only,
no tokens/PII).

## Convention for future work

- **Every by-id / by-endpoint mutation must be scoped to the authenticated user** at the
  app layer — the `postgres` owner role bypasses RLS, so app-layer ownership is the only
  boundary.
- **Any route that triggers paid synthesis (TTS) must** gate on `canUseAudio` **and** cap
  input length. `free` = no TTS is a real billing boundary; there is more than one choke
  point.
- **New public routes** that read the filesystem or fetch a URL must reuse the guarded
  seams (`readSkillFile`, `ssrfSafeFetch`/`validatePublicUrlWithDns`), never roll their own.
