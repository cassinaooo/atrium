---
name: project-security-conventions
description: Security invariants every new route/feature must keep (from the July 2026 review)
metadata:
  type: project
---

Security conventions established/confirmed by the **July 2026 security review**
(`docs/security-review-2026-07.md`, PR chain on `chore/security-review`). Keep these when
adding routes or features.

**App-layer ownership is the ONLY authz boundary.** The `postgres` owner role on
`src/lib/pg.ts` bypasses RLS (see [[project-direct-pg]]), so every by-id / by-endpoint
read/write MUST filter by the authenticated user. The review's #2 was a push-subscription
DELETE scoped only by `endpoint` (cross-user DoS) — fixed with `deleteOwnPushSubscription`.
Pattern: a user-facing delete/update takes `googleId` and adds `and user_id = $N`; an
unscoped by-key helper is allowed ONLY for server-internal use (e.g. pruning a push
endpoint the service already proved dead on 404/410).

**Paid-synthesis (TTS) routes need BOTH a tier gate and a length cap.** `free` = no TTS is
a real billing boundary with more than one choke point (see [[project-subscription-gating]]).
`canUseAudio(getUserSubscription(id))` must gate every synthesis path (snippet TTS AND
`/api/tts/preview`, POST and GET) — the review's #4 was preview missing it. And cap input
length before synthesis: whole-snippet TTS is capped at 50k chars (`?seg` is already
bounded by the 90s split); `body_markdown` is uncapped at save, so the route is the choke
point. `canUseAudio` == `canRefine` == `tier !== "free"`.

**Reuse the guarded seams for FS/URL access.** Public FS reads go through `readSkillFile`
(regex + containment); server-side URL fetches go through `ssrfSafeFetch` /
`validatePublicUrlWithDns` (DNS-pinned, redirect-revalidated). Review #7: the IPv6
link-local guard in `validate-url.ts` must cover the whole `fe80::/10` block (`/^fe[89ab]/`),
not just `fe8x`.

**Stripe webhook**: signature-verify the RAW body before parsing (never wrap the route in
`withLogging`), resolve the user ONLY by `stripe_customer_id` (never trust
`client_reference_id`/metadata from the payload for entitlement), and guard against
out-of-order redelivery — `applySubscriptionPatch` ignores any event whose `event.created`
predates `users.last_stripe_event_at` (migration `20260726*`). Stripe doesn't guarantee
ordering and retries on non-2xx.

**MCP/agent tokens**: the bulk-import bearer binds to an `iat` and is checked against the
oauth_token connection GENERATION (`isImportConnectionLive`), so a disconnect durably
revokes it even across a reconnect within the 30-min TTL. Every MCP tool call is scoped to
the caller's `google_id`; `origin` is a server-only arg, never from the request body (see
[[project-agent-skills]], [[project-mcp-connector]]).

**Known deferred/infra items** (not regressions — documented in the review): the
in-process `rate-limit.ts` is per-instance on serverless (needs a shared store to make
throttles real); and `next` is exactly-pinned at a version with published advisories —
bumping it is a deliberate framework upgrade (breaking `@modelcontextprotocol/sdk`) that
needs a full regression pass, not a security-sweep force-bump. `next/image` is unused so
`sharp` image CVEs are unreachable.
