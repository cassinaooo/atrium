---
name: project-landing-share-cta
description: "Landing 'Read: {Title}' CTA for share arrivals (feature/landing-share-cta): signed-out /i opener warm-lands with ?i=<short>; landing fetches title from GET /app/api/share-title (short id = token); owner rulings on trust + not-sensitive"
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
first tries `warmLandingRedirect` → redirects to the landing apex
`/?i=<short>` (+forwarded attribution). Gated on `process.env.VERCEL` (only
prod+preview serve a landing at the apex; local `/` is a 404) and best-effort
(any header hiccup → login). Copied share links stay compact — only the short
id rides the URL.

**Owner rulings (2026-08-01) — commit to memory:**
1. **The landing resolves the title by QUERYING an API with the short id as a
   sort of token** — NOT a signed title in the URL (an earlier crypto-signed
   approach was rejected). `landing/share-cta.js` reads `?i=<short>`, validates
   the short-id SHAPE client-side, then `fetch('/app/api/share-title?i=…')`; on
   a hit it swaps the CTA. Same-origin only (prod apex serves both landing +
   `/app/api`); on the landing's standalone preview the fetch 404s → stays
   "Try the app".
2. **Titles are NOT sensitive.** Anyone holding an app-generated share link may
   see the title; a 7-char nanoid short id is unguessable, so possessing a
   valid id is authorization enough. The endpoint is UNAUTHENTICATED and returns
   the title for ANY share short id (no per-share-type scoping — addressed
   included; `getShareTitleByShortId` reads `payload->>'title'`).
3. **"short id as token because we don't want the db trip on invalid ids"** →
   `GET /app/api/share-title` SHAPE-gates (`isShortId`, `src/lib/short-id.ts`,
   `[A-Za-z0-9_-]{7}`) and 400s malformed ids BEFORE any DB call; only
   well-formed ids reach `getShareTitleByShortId`. Per-IP rate limit (60/min)
   bounds enumeration of the well-formed space; `Cache-Control: public,
   max-age=300` on hits keeps repeats off the DB.

**CTA target avoids a redirect loop:** the swapped CTA points at
`/app/login?callbackUrl=/i/<short>` (+forwarded utm/ref), NOT back at `/i` —
signed-out is the only audience that reaches the landing, and login→claim
breaks the loop.

**Wiring gotchas:**
- `landing/share-cta.js` is a landing asset served at the apex → MUST be listed
  in `next.config.ts` rewrites (like `/analytics.js`) or it 404s and the swap
  silently no-ops. Keep in step with `landing/index.html`'s `<script>`.
- The title fetch is same-origin (`connect-src 'self'` already covers it). It
  only works where the apex serves BOTH bundles (prod) — the app preview's apex
  rewrites to landing PROD, and the landing preview has no `/app/api`, so full
  end-to-end is a prod behavior. Validate the pieces: the API endpoint (curl the
  app preview, shape-gate/404 visible) + the swap via the jsdom unit test
  (stubbed fetch) + a LOCAL same-origin screenshot (serve landing + a stub API
  on one origin).
- **No signing key / operator step** (the crypto approach's `SHARE_TITLE_SIGNING_JWK`
  was dropped): the feature is live wherever the app is deployed.

Tests: `share-title.test.ts` (api: 200/404/400-no-DB/429),
`landing-share-cta.test.ts` (real script vs mock DOM + stubbed fetch, jsdom),
`share-warm-redirect.test.ts` (URL shape + null fallbacks). Relates to
[[project-copy-link-shares]], [[project-attribution-capture]],
[[project-landing-page]].
