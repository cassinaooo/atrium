---
name: project-landing-share-cta
description: "Landing 'Read: {Title}' CTA for share arrivals (feature/landing-share-cta): signed-out /i opener warm-lands with an ECDSA-signed title token verified by the STATIC landing; owner rulings on title-trust + not-sensitive"
metadata:
  type: project
---

**Feature:** on the marketing landing (`landing/`), a visitor arriving from a
shared passage sees the CTA swapped from "Try the app" to **"Read: {Title}"**;
everyone else sees "Try the app" unchanged. Single-line, CSS ellipsis on long
titles (`.cta--read`).

**How share-arrival reaches the STATIC landing (the real path):** a share deep
link is `atrm.app/i/<short>?utm_source=share&…` → apex 307 → `/app/i/<short>`.
The signed-in path is unchanged (claims directly). The SIGNED-OUT `/i` opener
used to go straight to a cold `/login`; now `src/app/i/[shortId]/page.tsx`
first tries `warmLandingRedirect` → redirects to the landing apex `/?i&t&s&e`
(+forwarded attribution). Any miss (no signing key / no title / no host) falls
back to the exact old `/login?callbackUrl=/i/<short>` — behavior identical
wherever unconfigured. The COPIED link is untouched/compact: the title token is
minted at redirect time, not embedded in what the user copies (owner:
"maintain size").

**Owner rulings (2026-08-01) — commit to memory:**
1. A static page can't query the title, so it rides in the URL — but our own
   domain must not render an attacker-crafted `?t=…`. So **sign it**: the token
   is trusted as app-minted via crypto, not by convention.
2. **Titles are NOT sensitive.** Anyone holding an app-generated link may see
   the title (they can open the passage anyway). So the signature is an
   **INTEGRITY** boundary, not a confidentiality one — NO per-share-type
   scoping (addressed vs copy-link template) on the title lookup
   (`getShareTitleByShortId` reads `payload->>'title'` for any share).

**Crypto design (`src/lib/share-title-token.ts`):** ECDSA **P-256 / SHA-256**,
asymmetric BY NECESSITY — the landing is a public bundle so it can only hold a
PUBLIC key. Server signs `{i,t,e}` over the canonical message
`"atrium.share-title.v1\n{shortId}\n{title}\n{exp}"` (domain-separated; bump
version to rotate) with the private key from env **`SHARE_TITLE_SIGNING_JWK`**
(JWK string; `loadSigningKey` returns null on absence/parse → graceful disable).
`landing/share-cta.js` (plain JS, embedded PUBLIC key raw-b64url 87 chars,
overridable via `window.__ATRIUM_SHARE_PUBKEY__` for tests) verifies via Web
Crypto, checks 15-min expiry, then swaps both `a.cta` → text `Read: {title}`,
`title` attr = full title, href `/app/login?callbackUrl=/i/<short>` (LOGIN, not
`/i` — signed-out is the only audience, and it avoids the /i→landing redirect
LOOP) + forwarded utm/ref/code. Title capped `MAX_TITLE_LEN` (120) so signed ==
displayed. The message string is the ONE contract between TS + landing JS;
`tests/unit/landing-share-cta.test.ts` cross-checks by signing with the server
signer and verifying with the real script.

**Wiring gotchas:**
- `landing/share-cta.js` is a landing asset served at the apex → MUST be listed
  in `next.config.ts` rewrites (like `/analytics.js`) or it 404s and the swap
  silently no-ops. Keep in step with `landing/index.html`'s `<script>`.
- The warm redirect's origin comes from the request `host` header (works on
  prod + preview; the apex serves the landing there). LOCAL dev has no landing
  at `/` (rewrite off), so DON'T set `SHARE_TITLE_SIGNING_JWK` locally — it'd
  redirect to a 404. Unit-test the redirect builder directly instead.
- Prod is an **operator step** (mirrors VAPID/`enable_push`): set
  `SHARE_TITLE_SIGNING_JWK` in Secret Manager → terraform → Vercel, and the
  committed public key in `share-cta.js` must match. Until then the warm path is
  dormant and falls back to login (no breakage). Preview/demo the landing swap
  with a HAND-SIGNED URL (sign with the committed keypair's private half) — it
  verifies against the committed public key regardless of app env.

Tests: `share-title-token.test.ts` (roundtrip/tamper/expiry/graceful-null),
`landing-share-cta.test.ts` (real script vs mock DOM, jsdom),
`share-warm-redirect.test.ts` (URL shape + null fallbacks). Relates to
[[project-copy-link-shares]], [[project-attribution-capture]],
[[project-landing-page]].
