---
name: project-mcp-connector
description: MCP connector (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: fc909938-dffc-493a-bd87-e1945a19d7aa
---

**PR #193** (`feature/mcp-connector`). A remote MCP server so a user asks Claude /
ChatGPT / Gemini "save this passage/link to Atrium" → lands in their account, plus a
Settings "Connector" panel. Full write-up: `docs/mcp-connector.md` (§7 = final arch).
Validated END-TO-END on a prod build (DCR→consent→token→tools/list→save_passage+
save_link persist→disconnect).

**Architecture:** full OAuth 2.1, authorization server DELEGATED to OSS
**`@mcpauth/auth`** (self-hosted in-app, NOT hand-rolled, NO vendor). Our MCP route =
thin **resource server**; @mcpauth/auth's `authenticateUser()` reads the EXISTING
NextAuth/Google session → MCP tool gets our own **google_id** as `session.user.id` →
direct into `createSnippet`/`saveLink`. No identity reconciliation.

**Files:** `src/mcpauth.ts` (McpAuth config + PostgresAdapter), `src/app/api/oauth/
[...route]` (AS: DCR/authorize/token/discovery), `src/app/api/mcp/[transport]`
(resource server, mcp-handler + withMcpAuth, tools save_passage + save_link(beta)),
`src/lib/save-content.ts` (shared savePassage/saveLink — items/link route refactored
onto it too), `src/lib/mcp-tools.ts`, `src/lib/mcp-auth.ts` (withMcpAuth),
`src/lib/mcp-connection.ts` + `src/app/api/mcp/connection` (Settings status/disconnect),
`src/components/MCPSettings.tsx`. Migration `20260709000000_mcp_oauth.sql`.

**Owner decisions:** OAuth over PAT (setup friction for non-tech users); OSS lib over
vendor (reuse our login, no vendor); tools = save_passage(ready)+save_link(beta,
links gated OFF in-app per [[project-links-feature-flag]]); clients Claude/ChatGPT/
Gemini; one active connection (disconnect = delete all user's oauth_token rows).

**HARD-WON INTEGRATION GOTCHAS (@mcpauth/auth 0.1.4, young lib — versions PINNED):**
- **Peer `next@^15` vs our 16** → `npm ci`/Vercel ERESOLVE. Fix: repo **`.npmrc`
  `legacy-peer-deps=true`** (local install also needs `--legacy-peer-deps`). Proven
  to work on 16 e2e.
- **Ships a `development` export → raw `.ts`** → Next dev webpack ModuleParseError.
  Fix: **`transpilePackages: ["@mcpauth/auth"]`** in next.config.ts.
- **Signing secret required in prod** — @mcpauth/auth throws at MODULE LOAD
  (internalState.js) if its hardcoded `MCPAUTH_SECRET` is unset + NODE_ENV=production →
  would fail the whole app's build "collect page data". Fixes: (a) routes
  **lazy-import** `@/mcpauth` (oauth route + withMcpAuth use `await import`) so build
  passes without it; (b) set it at runtime. **Operator-facing name is `MCP_AUTH_SECRET`**
  (owner renamed for consistency with MCP_ISSUER_URL); `src/lib/mcpauth-env.ts` bridges
  it to the library's MCPAUTH_SECRET and MUST be the FIRST import in src/mcpauth.ts
  (before @mcpauth/auth loads; safe because package.json has no sideEffects:false).
  Operator step (Secret Manager→terraform→Vercel). In CI ui job env + `.env.example`.
  Also `MCP_ISSUER_URL` = canonical origin (must match the domain the user signs in on;
  NextAuth cookie lives there). Defaults: MCP_ISSUER_URL→VERCEL_URL→localhost:3000.
- **Global pg type parser breaks its expiry checks.** `src/lib/pg.ts` sets a GLOBAL
  pg parser re-emitting timestamps as ISO strings; @mcpauth/auth does `new Date() >
  expiresAt` → string compare always-false → tokens/codes never expire. Fix: give the
  mcpauth PostgresAdapter pool its OWN `types` (Date parser for OID 1114/1184) via
  PoolConfig.types (src/mcpauth.ts).
- **oauth_client.redirect_uris/grant_types = `text[]` NOT jsonb.** The lib's schema
  generator maps string[]→jsonb but the kysely adapter inserts RAW JS arrays →
  node-pg serialises as PG array literal `{...}` → "invalid input syntax for type
  json". Native text[] matches. (Also its error handler uses pg error.code as HTTP
  status → RangeError; a red herring once the insert works.)
- **basePath /app:** handlers route off the `[...route]` catch-all param (basePath-
  independent), but discovery URLs come from `issuerUrl`+`issuerPath` config → set
  `issuerPath:"/app/api/oauth"`. Consent form action drops /app but the next.config
  `/api/:path*` 308 bridges it. Public endpoints: MCP `/app/api/mcp/mcp`, OAuth
  `/app/api/oauth/*`. mcp-handler `basePath:"/api/mcp"` (Next strips /app).
- **DISCOVERY BUG — basePath /app vs RFC 8414 (PR #197 is the REAL fix; #196 was wrong).**
  Claude "Couldn't register" = it can't find the AS metadata. A client derives the AS-
  metadata URL from the AS IDENTIFIER (oauth-protected-resource `authorization_servers[0]`)
  via **RFC 8414 HOST-INSERTION** — always rooted at the host APEX:
  `https://host/.well-known/oauth-authorization-server[+identifier-path]`. Never under
  /app. @mcpauth/auth serves the doc ONLY at the path-SUFFIX `/app/api/oauth/.well-known/…`
  → apex 404 → Claude (does NOT fall back to suffix) never DCRs. **#196 (advertise the
  /app/api/oauth identifier + rely on suffix) FAILED for exactly this reason.** REAL fix
  (#197), two parts: (a) `oauth/[...route]/route.ts` advertises the **APEX origin** as
  issuer/authorization_servers + pins `resource` to the exact MCP URL; (b) **`vercel.json`
  EDGE rewrites** map apex `/.well-known/*` → `/app/api/oauth/.well-known/*`. MUST be the
  edge layer: a Next rewrite errors on out-of-basePath source (`invalid-external-rewrite`),
  and **middleware's matcher is force-prefixed to `/app`** (seen in compiled
  `middleware-manifest.json`) so it can NEVER see the apex. Endpoints stay under
  /app/api/oauth (absolute, fine). Lesson: simulate the client's FULL chain via RFC 8414
  **host-insertion** (scratch `discovery-chain.mjs`), NOT the suffix form / a direct
  /register hit — the direct test masked this for TWO rounds. jwks_uri is advertised but
  500s (opaque tokens, no MCPAUTH_PRIVATE_KEY) — NOT on the connect path, left as-is.
- **ENDPOINT PATH: `/app/api/agents/v1/mcp`** (PR #197; was the ugly double-`mcp`
  `/app/api/mcp/mcp`). Route at `src/app/api/agents/v1/[transport]/route.ts`, mcp-handler
  `basePath:"/api/agents/v1"`. Connection status route stays at `/api/mcp/connection`
  (internal, not user-facing). Renamed safely — NO client had ever connected, no migration.
- **zod must be v3** (SDK raw-shape), not v4. mcp-handler needs
  `@modelcontextprotocol/sdk` EXACTLY 1.26.0.
- OAuth flow has a **consent page** (POST allow=true) — expected; login page now
  honours a same-origin `callbackUrl` so the flow resumes after Google sign-in.
- **CSP `form-action 'self'` BLOCKED the consent redirect (PR #200) — "hang after Allow".**
  The @mcpauth/auth consent page submits a form the server 302-redirects to the registered
  CLIENT callback (`https://claude.ai/api/mcp/auth_callback`). Browsers enforce `form-action`
  ACROSS a form submission's redirect chain, so `'self'` silently blocks the cross-origin
  redirect → browser hangs on /authorize, code never reaches Claude (authorization_code row
  created + 302 returned, but **0 tokens / no /token call** in logs). Fix: `form-action
  'self' https:` in next.config CSP (an AS must reach arbitrary registered https callbacks);
  guarded in `tests/unit/csp-telemetry.test.ts`. **5th masked bug — `fetch()` does NOT
  enforce form-action, only a real browser does**, so every scripted e2e passed. Repro:
  headless Chromium (scratch `csp-repro.mjs`) — with 'self' console logs "violates …
  form-action 'self'. The request has been blocked" + page never leaves /authorize; with
  https: no violation + navigates to claude.ai. Diagnose the flow via prod DB (Supabase MCP:
  oauth_authorization_code/oauth_token counts) + Vercel MCP get_runtime_logs (project
  `reader-app`, team `team_ZUV9snRPvaIUeUq4CEKD90LD`).
- **DCR clients MUST be forced PUBLIC/`none` (PR #199) — Claude "Client not found" at
  /token.** Claude's DCR sends `token_endpoint_auth_method: client_secret_post` → the lib
  stores it CONFIDENTIAL with a client_secret. But Claude is PUBLIC (PKCE, sends NO secret
  at /token) → `getClient()` (storage.js: non-"none" client + missing secret ⇒ returns
  null) → `invalid_client: "Client not found."` Diagnosed via the prod `oauth_client`
  table (9 clients, **0 codes, 0 tokens** = nobody ever completed; the "Claude" row was
  client_secret_post+has_secret). Fix: oauth `[...route]` PRE-processes `POST /register`,
  reads the JSON body, sets `token_endpoint_auth_method="none"`, rebuilds a `NextRequest`
  (drop content-length) → forces every client PUBLIC (PKCE). RFC 7591 §3.2.1 allows the AS
  override. **4th time DISABLE_AUTH/explicit-none e2e masked a prod bug** — my probes all
  sent `none`; only the confidential path (Claude's) was untested. Query prod DB via the
  Supabase MCP `execute_sql` (project ref `guhxfxwgegasigjlqxwx`).
- **`signInUrl` MUST return an ABSOLUTE url (PR #198).** @mcpauth/auth passes it
  straight to `NextResponse.redirect()`, which throws "Please use only absolute URLs"
  on a relative path → **/authorize 500 for any SIGNED-OUT visitor**. Fix: prepend
  ISSUER_URL (`${origin}/app/login?callbackUrl=…`); callbackUrl stays relative. This
  path runs ONLY when signed out, so **DISABLE_AUTH masks it** (stubs a session →
  authenticateUser resolves → signInUrl never fires) — must validate signed-out
  (`DISABLE_AUTH=false` on a prod build; unauth /authorize must 302 to /app/login,
  NOT 500). Third time DISABLE_AUTH hid a prod-only MCP bug.
- **vercel.json is fine alongside the aligner:** the aligner is a Cloud Run service
  called from app code via the `ALIGNER_URL` env (terraform/aligner.tf), NOT a vercel
  rewrite — adding the discovery `vercel.json` doesn't touch it. (`vercel curl` will
  CONTAMINATE the working-tree vercel.json with pulled build-output `service` rewrites +
  a `-w` file — `git checkout -- vercel.json` and rm them; don't commit.)

**Testing:** save-content + mcp-tools units; mcp-connector Playwright (panel + OAuth
discovery). Full flow tested via a headless DCR→token→tools script (DISABLE_AUTH makes
/authorize resolve to test-user). SNIPPET WRITES 500 under `next dev` (pg toISOString,
[[project-direct-pg]]) → validate saves on a PROD build.

**ROOT CAUSE of the claude.ai "can't reach this site" after Allow (PR #285, the real
fix).** The consent form `action` @mcpauth/auth emits is `${issuerUrl}/api/oauth/authorize`
— **WITHOUT Next's `/app` basePath** (it ignores issuerPath for the action). So clicking
Allow POSTs to the APEX, and the next.config `/api/:path*`→`/app/…` **308** forces the
browser to **re-submit its POST body across the 308**. iOS Chrome (signed-in) fails that
re-POST → Chrome's own "Não é possível acessar esse site … pode estar temporariamente
indisponível ou pode ter sido movida permanentemente" page — a CONNECTION-level failure
(no HTTP response, no ERR_ code, NOT the server's HTML error page). The tell: every GET
before it (login, the consent page) targets `/app` directly and works; only the consent
POST goes apex→308. Server is 100% healthy for the URL (302→login in ~150ms from a US
edge; the exact URL is NOT broken — verified repeatedly). Diagnosis nailed via the
screenshot (Gemini-transcribed the exact URL + confirmed no ERR_ code) + the owner's "this
happens AFTER consent" detail. **Fix:** the `oauth/[...route]` dispatch rewrites the consent
page's form `action` to the absolute `/app/api/oauth/authorize` URL → Allow is a single
DIRECT POST (a direct POST to `/app/api/oauth/authorize` 302s straight to the client
callback; no apex, no 308, no body re-submission). Verified end-to-end in a real browser:
consent → Allow → `claude.ai/api/mcp/auth_callback?code=…`, one POST, zero 308 hops. Logs
`oauth.consent_action_rewritten`. **Lesson: an apex→/app 308 on a POST is fragile — keep
POST targets on `/app` directly; GET-only paths can rely on the 308.**

**PR #285 (legible + logged /authorize) + how to diagnose the connect flow.** The
OAuth `[...route]` now (a) LOGS every AS request/response — `oauth.request`,
`oauth.response{status}`, `oauth.authorize_error{error,description}` — and (b) for a
BROWSER (`Accept: text/html`) renders `/authorize` errors as a branded HTML page
(`authorizeErrorPage`) instead of raw `{"error":…}`, which webviews show as "page
unavailable / may have been moved permanently". Machine callers (Accept json) + all
other endpoints keep untouched OAuth JSON; thrown handlers (500) render HTML for
browsers, re-throw for machines. **These logs go to VERCEL logs, NOT Sentry** (server
`logger` convention; Sentry only has client + aligner events — a `sentry-logs` query
for `api.*`/`auth.*`/`oauth.*` returns nothing). Guard: `oauth-authorize-error-page.test.ts`.

**Diagnostic playbook (proved the flow is HEALTHY server-side, could NOT repro a
break):** the whole flow works end-to-end LOCALLY incl. a real headless Chromium
(consent → Allow → claude.ai, zero CSP violations). Techniques worth reusing:
- **Test the signed-IN /authorize WITHOUT DISABLE_AUTH** (which masks prod-only auth
  bugs — the trap behind #198–#200): mint a real Auth.js session cookie with
  `@auth/core/jwt` `encode({token:{sub:'test-user'},secret:AUTH_SECRET,salt:'authjs.session-token'})`
  and send it as the cookie. authenticateUser→nextAuth() reads it → consent renders.
- **`/token` distinguishes client existence:** bogus client → `401 invalid_client`
  ("Client authentication failed"); real client + bad code → `400 invalid_grant`. So a
  no-browser probe can prove a `client_id` still exists in prod without a session.
- **disconnect (`revokeMcpConnections`) deletes oauth_token + oauth_authorization_code
  ONLY, never `oauth_client`** — clients persist forever (no TTL), so "stale client
  after reconnect" is NOT a failure mode; a reused client_id is still valid.
- **PROD-ONLY code path local `.env.local` misses:** prod sets
  `AUTH_REDIRECT_PROXY_URL=https://atriumreader.com/api/auth` (terraform env_vars.tf,
  for Google-consent branding) which activates Auth.js's redirect-proxy + **encrypted
  `state` cookie** path; without it locally you only exercise the pkce-only path. Set it
  (+ dummy AUTH_GOOGLE_ID/SECRET) to mimic prod. The one truly untestable step is the
  real Google identity round-trip (needs prod creds) — but it's proven working by the
  fact that NORMAL logins work (same machinery; MCP only differs by a longer callbackUrl).
- **`@auth/core` 0.41.3 (#278) GHSA-x445-f3h2-j279 is a red herring for connect:** its
  fix only seals `provider.id` into the pkce/state/nonce check cookies + rejects on
  mismatch — a NO-OP for our single Google provider.
- The resume after Google lands on the APEX `/api/oauth/authorize` (Next strips /app
  before @mcpauth/auth builds the callbackUrl) → relies on the next.config
  `/api/:path*`→`/app/…` **308**; verified session survives that 308 into consent.
- Known unrelated inconsistency (NOT the connect blocker — user reaches Google, i.e.
  past discovery): AS metadata advertises OIDC-ish fields + a `jwks_uri` that 404s at
  apex / 500s at suffix, and serves no `/.well-known/openid-configuration`. Needs a
  signing key (operator) → own PR.

Relates to [[feedback-random-ports]] (I wrongly used :3000; use a random port next
time), [[feedback-pr-preview-url]], [[project-direct-pg]], [[project-snippets]].
