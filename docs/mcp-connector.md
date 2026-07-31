# MCP Connector — save to Atrium from an AI assistant

**Status:** approved — implementing. This doc began as Step-1 findings; §7 records the
**final architecture** the owner approved (it supersedes the earlier PAT-vs-OAuth
exploration kept below for context).

> **FINAL DECISION (2026-07-09).** Full **OAuth 2.1**, with the authorization server
> **delegated to the OSS library [`@mcpauth/auth`](https://github.com/mcpauth/mcpauth)**
> self-hosted in this app — so we do **not** hand-roll OAuth. Our MCP route is a thin
> **resource server**. `@mcpauth/auth`'s `authenticateUser()` reads our **existing
> NextAuth/Google session**, so there's no second login and the MCP tools receive our
> own `google_id` as `session.user.id` — a direct map to `createSnippet(googleId, …)`.
> Tools: `save_passage` (ready) + `save_link` (beta). Clients: Claude, ChatGPT, Gemini.
> See §7.

> **UPDATE (2026-07-25, feature/agent-skills).** The tool surface expanded from the two
> v1 write tools to the full **passages + Lists** surface — and **`save_link` was
> REMOVED** (links are gated off in-app; agents save passages). The surface is defined
> in ONE place, `registerAtriumTools` (`src/lib/mcp-tools.ts`): `get_started`
> (self-driving onboarding: returns the tool guide + the SKILL.md bodies inline
> + self-install URLs — skills served publicly at `/app/api/agents/v1/skills`),
> `save_passages` (batch ≤50, one rate slot; the redundant single-item
> `save_passage` was dropped), `save_passages_from_urls` (raw text/markdown only —
> deliberately NO HTML crawling), `list_collection` (the unified typed library read:
> item_type list | article | passage, word_count/listen_minutes on passages; with
> `list_id` = a list's contents — in-list rows are invisible to the Collection
> queries, so this is the ONLY way agents see organized content), `get_passage`,
> `list_lists`, `create_list`, `add_passages_to_list`, `remove_passages_from_list`,
> `rename_item` (passage/list titles), `set_refined_markdown` (edits the refinement
> overlay, never body_markdown; null reverts), `begin_import_session`.
> Policy: **write + safe-read, no destructive ops** (no archive/delete via agent token).
> `begin_import_session` mints a 30-min sealed HMAC credential (signed with
> `MCP_AUTH_SECRET`, `src/lib/import-session.ts`) for `POST /app/api/agents/v1/import`
> — bulk passage upload from agent-side scripts so large content never passes through
> the model's context; disconnecting the connector revokes all outstanding tokens
> (live-grant check per request). User-facing **Agent Skills** that pair with these
> tools live in **`skills/`** (`importing-passages`, `organizing-lists`).

## Goal

Let a user tell an AI assistant "save this link / passage to Atrium" and have it
land in the right user's account. Primary clients: **Claude (claude.ai) and Claude
Code**. Bonus: other MCP clients (ChatGPT, Cursor, VS Code, Windsurf). Plus an
**"Install MCP / Connector"** panel in Settings so a user can connect their own
account.

---

## 1. What the ecosystem actually requires today (verified, not from memory)

MCP has standardized on **remote servers over Streamable HTTP** with **OAuth 2.1**
as the auth story. The relevant facts as of mid-2026:

- **Transport.** Remote MCP is **Streamable HTTP** (single POST/GET endpoint;
  stateless works on serverless). The older stateful SSE transport still exists but
  needs session persistence (Redis) and is on the way out. We want Streamable HTTP —
  it maps cleanly to one Vercel Node route handler with no Redis.
- **Claude connects from Anthropic's cloud, not the user's device.** Across
  claude.ai, Claude Desktop, and mobile, Claude reaches your MCP server from
  Anthropic's infrastructure. **The server must be reachable on the public internet.**
  Ours already is (Vercel).
- **Claude custom connectors** are added under Settings → Connectors → "Add custom
  connector" by pasting the server URL. Available to **Pro, Max, Team, Enterprise**
  (Team/Enterprise: an org owner adds it, members authenticate individually). Free
  cannot add custom connectors. **Claude Code** adds the same remote server via
  `claude mcp add --transport http <name> <url>`.
- **Auth options Claude supports for a custom connector:**
  1. **OAuth 2.1 + PKCE** — the "Connect" button flow. The MCP server acts as an
     OAuth **resource server**: it advertises Protected Resource Metadata
     (RFC 9728) at `/.well-known/oauth-protected-resource`, returns `401` with a
     `WWW-Authenticate` header pointing there, and points at an Authorization Server
     (RFC 8414 metadata, RFC 7591 Dynamic Client Registration). This is the
     spec-compliant, best-UX path — **but it means we run an OAuth authorization
     server.**
  2. **Static request headers** — Claude's connector config has a "Request headers"
     field where the user pastes e.g. `Authorization: Bearer <token>`. Every request
     carries it. This is the low-friction path and needs **no OAuth server**.
- **OAuth spec bar is high.** The Nov 2025 revision makes **PKCE (S256) mandatory**,
  bans the implicit grant, requires Resource Indicators (RFC 8707) so a token minted
  for us can't be replayed elsewhere, and requires PRM discovery. Getting an
  authorization server subtly wrong is the documented "one-click account takeover"
  footgun (confused-deputy, token pass-through, open redirect). This is real work and
  real risk.

### Cross-client reach (the "other bots" bonus)

A single remote MCP server reaches, in practice:

| Client | Remote MCP | Auth it accepts | Notes |
|---|---|---|---|
| **Claude.ai** (Pro/Max/Team/Ent) | ✅ | OAuth **or** static header | Custom connector by URL |
| **Claude Code** | ✅ | OAuth **or** `--header` | `claude mcp add --transport http` |
| **ChatGPT** (Plus/Pro/Business) | ✅ | OAuth (Developer Mode) | Settings → Apps & Connectors → Advanced → Developer Mode |
| **Cursor** | ✅ | OAuth **or** header in `mcp.json` | |
| **VS Code / Copilot** | ✅ | OAuth **or** header | `#`-mention the server |
| **Windsurf, Zed** | ✅ | header (Zed is header-only) | |

**Takeaway:** one properly-built remote MCP server covers all of them. **A static
bearer header works on every client** (you can always paste a header). **OAuth works
on all except Zed.** So the auth choice trades UX polish (OAuth's one-click) against
build cost and risk — the reach is similar either way because a header is universally
accepted.

---

## 2. How Atrium saves content today (our stack)

Confirmed against the repo:

- **Save a passage (snippet):** `POST /app/api/snippets`, body
  `{ body_markdown, raw_html?, title?, source_url?, speech_text? }`, session-authed,
  rate-limited 20/min, auto-titles from the body. → `createSnippet(googleId, …)` in
  `src/lib/snippets-db.ts`. **This is the production-ready path.**
- **Save a link (item):** `POST /app/api/items`, body `{ url }`, session-authed,
  rate-limited 10/min. Server-side `fetchPageMeta(url, 5000)` (regex, SSRF-guarded via
  `validatePublicUrl`) fills title/og/favicon, then `createItem(googleId, …)` in
  `src/lib/db.ts`.
- **Link-saving is gated OFF (PR #182).** `src/lib/links-flag.ts` +
  `FeatureSettings.tsx` hide the "Paste a link…" box behind an on-device localStorage
  toggle, default OFF, because the feature "isn't ready for prime time." **The gate is
  UI-only** — the `POST /app/api/items` route still works server-side. So MCP link-save
  is technically independent of the flag, which is exactly why it needs an explicit
  decision (see §6).
- **Auth:** NextAuth v5 (Auth.js) with **Google as the identity provider**. Routes do
  `const s = await auth(); if (!s?.user?.id) 401`. `session.user.id` is the Google id;
  data modules resolve it to `user_id` via a `users` JOIN (`src/lib/pg.ts`).
  **Crucially: NextAuth here is an OAuth *client* of Google. We are not an OAuth
  *authorization server* today, and have no API-token / bearer mechanism.** Adding one
  is net-new.
- **Route conventions:** `export const runtime = "nodejs"`, wrapped in
  `withLogging` (logs request/response bodies + `x-request-id`), per-user `rateLimit`,
  `{ error }` + status on failure. **`rateLimit` is in-process** (`src/lib/rate-limit.ts`
  says so) — fine for a single instance, **not reliable across Vercel's serverless
  fan-out**. A public write surface needs a shared limiter.
- **Hosting:** Next.js 16 on Vercel, **`basePath: "/app"`**, Node runtime, direct
  Postgres pool. Everything is served under `/app/…`.

---

## 3. Recommended architecture

### Hosting: a Next route handler in this app (not a separate service)

Host the MCP server **in this Next.js app** as one Streamable-HTTP route handler using
**`mcp-handler`** (Vercel's adapter; `mcp-handler` + `@modelcontextprotocol/sdk` +
`zod`). Reasons: it reuses our exact save code (`createSnippet`/`createItem`,
`fetchPageMeta`, `pg.ts`), deploys with the app, and needs no Redis for stateless
Streamable HTTP. A separate service would duplicate auth + DB access for no gain.

**basePath interaction (important).** `mcp-handler`'s default layout is
`app/api/[transport]/route.ts`, but a bare `[transport]` segment at
`src/app/api/` would sit alongside our existing static routes (`items`, `snippets`,
`profile`, …). Next resolves static segments before dynamic ones so it wouldn't
break them, but it's fragile. **Plan:** nest it — `src/app/api/agents/v1/[transport]/route.ts`
with the adapter `basePath` set to `/api/agents/v1` (our Next `basePath: "/app"` is applied
on top by the framework). Public MCP endpoint:

```
https://atriumreader.com/app/api/agents/v1/mcp        (Streamable HTTP)
```

That `/app/api/agents/v1/mcp` URL is what a user pastes into Claude. (`mcp` is
mcp-handler's `[transport]` segment for Streamable HTTP. The earlier `/app/api/mcp/mcp`
had an awkward double `mcp`; renamed to the versioned `agents/v1` namespace before any
client had connected, so there was no installed base to migrate.)

### Tools exposed

Two write-only tools, each a thin wrapper over the existing save path:

- **`save_passage`** — `{ text (markdown), title?, source_url? }` → `createSnippet`.
  The headline tool; snippets are production-ready.
- **`save_link`** — `{ url, title? }` → `fetchPageMeta` + `createItem`. Gated by
  decision in §6 (links are "not ready").

Write-only by design in v1: **no read/list/delete tools**, to keep the new public
surface from exposing a user's library or enabling destructive calls.

### Auth: recommended **Personal Access Token (bearer), OAuth as a fast-follow**

Two viable models:

**Option A — Personal Access Token (recommended for v1).**
User signs into Atrium, opens Settings → "Install MCP / Connector", clicks **Generate
token**, and pastes `Authorization: Bearer atr_…` into the client's header field. The
MCP route verifies the token → resolves the user → saves to *their* account.

- **Why recommended:** we have **no OAuth authorization server** and NextAuth is a
  Google *client*, so OAuth means building + securing an AS (DCR, PKCE, consent,
  refresh, resource indicators) — the single biggest cost and the documented
  account-takeover footgun. A PAT is a small, well-understood surface that is **secure
  when done right** and reaches **every client** (all accept a header, incl. Zed).
- **Security shape:** token is random 256-bit, shown **once**, stored **hashed**
  (SHA-256) in a new `mcp_tokens` table (`id, user_id, token_hash, name, created_at,
  last_used_at, revoked_at`), **scoped to the save tools only**, **revocable** from
  Settings, with a visible prefix (`atr_live_ab12…`) for identification. Per-token,
  shared-store rate limiting.
- **Cost of the trade-off:** no one-click "Connect" card; the user copies a token.
  Acceptable for v1 and reversible.

**Option B — Full OAuth 2.1 resource server + authorization server.**
Implement PRM discovery, an `/authorize` endpoint that reuses the existing Google
sign-in for the user step, `/token`, PKCE, and DCR. Best UX (one-click Connect on
claude.ai and ChatGPT), short-lived + refreshable tokens, cleanest revocation.

- **Cost:** substantially more code and a security-critical surface to get exactly
  right. Best as a **v2** once the write path and Settings UX are proven, layered in
  front of the same resource server with **zero change to the tools**.

**Recommendation: ship Option A (PAT) first; design the resource server so Option B
slots in later without reworking the tools or the DB.**

### Settings "Install / Connect" UX

New "Connector" section in `src/app/(tabs)/settings/page.tsx` (slots after **Features**,
matching the existing `.label` + `.setting-card` pattern), backed by a new
`MCPSettings.tsx` client component + a `POST /app/api/mcp/token` (mint) /
`DELETE …/token/:id` (revoke) route:

- **Generate token** button → shows the token **once** in a copy field, with a "copy"
  affordance and a "you won't see this again" note. **One active token per user** —
  regenerating revokes the prior one; a **Revoke** button disconnects.
- The **server URL** shown ready to copy, plus **per-client connect instructions** for
  the three locked clients: **Claude.ai** (paste URL + `Authorization` request header),
  **Claude Code** (`claude mcp add --transport http atrium <url> --header …`),
  **ChatGPT** (dev-mode connector, paste token as static auth), **Gemini CLI**
  (`gemini mcp add … --header …`).
- Status line: connected (token active, last used) vs not connected.
- Copy follows the owner's style: plain, concrete, imperative, no ornament.

---

## 4. Security considerations (new public, user-scoped write surface)

- **This is the first non-cookie, internet-facing write path.** Treat it as hostile.
- **Token at rest:** hash only (SHA-256), never store or log the plaintext. Show once.
  `withLogging` currently logs request bodies — ensure the `Authorization` header and
  the mint response are **not** logged in the clear.
- **Scope minimally:** save-only tools, no read/list/delete in v1.
- **SSRF:** `save_link` must reuse `validatePublicUrl` + `fetchPageMeta`'s existing
  guards. No new fetch path.
- **Rate limiting:** the in-process `rateLimit` is **per-instance** and won't hold on
  serverless. A public surface needs a **shared limiter** (Upstash/Redis or a DB
  counter) keyed per token and per user. Flag as required, not optional.
- **Abuse / content:** cap body size, sanitize as the existing snippet path does
  (`body_markdown` is canonical + sanitized; `raw_html` never rendered). An assistant
  saving attacker-authored page text is bounded by the same XSS posture already in place.
- **Prompt injection:** a page could tell the assistant to "save spam." The human asked
  to save, and tools are write-only to the user's own account, so blast radius is the
  user's own library. Note it; don't over-engineer.
- **Revocation + observability:** revoke from Settings; log `mcp.save`, `mcp.auth_fail`,
  `mcp.token.minted/revoked` via `logger` so the surface is legible in Vercel logs, the
  same convention as `push.*`.
- **OAuth-specific pitfalls (if/when Option B):** enforce PKCE S256, exact-match redirect
  URIs, Resource Indicators (RFC 8707) so our tokens can't be replayed at another server,
  and never pass a client token through to a downstream service (confused deputy).

---

## 5. What we build (once approved)

1. `mcp_tokens` table + migration (backward-compatible / additive).
2. `src/lib/mcp-tokens.ts` — mint (hash), verify, list, revoke. Unit-tested (TDD).
3. `src/lib/mcp-auth.ts` — extract + verify bearer, resolve user, shared-store rate limit.
4. `src/app/api/mcp/[transport]/route.ts` — `mcp-handler` server, `save_passage`
   (+ `save_link` per §6), each calling existing save code.
5. `POST/DELETE /app/api/mcp/token` — mint/revoke, session-authed.
6. `src/components/MCPSettings.tsx` + Settings section + connect instructions.
7. Tests: token lib (unit), MCP save route (integration, mocked auth/db), Settings UI
   (Playwright).
8. CSP / config: no new `connect-src` (server-to-server, not browser-initiated).

---

## 6. Decisions — LOCKED (owner, 2026-07-09)

1. **Auth model → PAT bearer (Option A).** Ship personal-access-token bearer auth for
   v1; design the resource server so OAuth 2.1 can layer in front later with no tool
   changes. Rationale confirmed with the owner: for the *user* there is no ongoing-use
   difference (both send `Authorization: Bearer …` on every call) and all three target
   clients accept a static bearer, so the only real cost is a bit more setup friction +
   a longer-lived secret — mitigated by hash-at-rest, save-only scope, show-once, one
   active token, instant revoke.
2. **Tool scope → both, `save_link` flagged beta.** Expose `save_passage` (production)
   and `save_link` (labeled beta, since in-app links are gated OFF per PR #182). Both
   write-only.
3. **Cross-client reach → Claude, ChatGPT, Gemini.** Verify + document connect flows
   for all three (Claude.ai + Claude Code, ChatGPT dev mode, Gemini CLI). All accept a
   static bearer header (confirmed).
4. **Hosting → in this Next app** (route handler via `mcp-handler`).
5. **Token model → one active token per user.** Regenerating revokes the prior token.

### Ongoing-use parity note (why PAT ≈ OAuth for the user)

| | OAuth 2.1 | PAT (chosen) |
|---|---|---|
| Every tool call | `Authorization: Bearer <short-lived>` | `Authorization: Bearer <PAT>` |
| Setup | click Connect → Google → Allow | copy token → paste URL + header |
| Ongoing UX | identical | identical |
| Token lifetime | short, auto-refresh | long-lived, revocable |
| Build cost / risk | high (own AS: DCR, PKCE, consent) | low (hash + verify a bearer) |

Client static-bearer support (all ✅): Claude.ai (Request headers), Claude Code
(`--header`), ChatGPT dev mode ("paste an API token" static auth), Gemini CLI
(`--header`).

---

## 7. Final architecture (approved, implementing)

**Delegated OAuth — we run a resource server, `@mcpauth/auth` runs the authorization
server, both inside this Next app.** No hand-rolled OAuth; no vendor; one login.

```
Claude / ChatGPT / Gemini
        │  (adds connector by URL → Streamable HTTP)
        ▼
/app/api/agents/v1/mcp   ── resource server (mcp-handler + withMcpAuth)
        │  401 + WWW-Authenticate → resource_metadata
        ▼
/app/api/oauth/*   ── authorization server (@mcpauth/auth)
        │  DCR (RFC 7591) · /authorize · /token · PKCE · discovery
        ▼
authenticateUser() → reads our NextAuth (Google) session → user.id = google_id
        ▼
Atrium tools (registerAtriumTools) → save-content / snippets-db / lists-db (google_id)
```

**Pieces:**
- **Deps:** `@mcpauth/auth` (AS + `PostgresAdapter` store, uses `kysely`+`pg`),
  `mcp-handler` + `@modelcontextprotocol/sdk@1.26.0` + `zod@^3` (resource server/tools),
  `uuid`. Note `@mcpauth/auth` peers `next ^15` (we're on 16) → installed with
  `--legacy-peer-deps`; it's young (v0.1.4) — the maturity caveat the owner accepted.
- **`src/mcpauth.ts`** — `McpAuth({ adapter: PostgresAdapter({connectionString: DATABASE_URL}),
  issuerUrl, issuerPath, authenticateUser: () => auth().then(s => s?.user ?? null), signInUrl })`.
- **`src/app/api/oauth/[...route]/route.ts`** — wraps `handlers` (the AS endpoints +
  `.well-known` discovery + DCR). **Discovery fix (see the DISCOVERY GOTCHA below):** the
  route rewrites the AS-metadata `issuer` and protected-resource `authorization_servers` to
  the **apex origin**, and pins `resource` to the exact MCP URL. Endpoint URLs are untouched.
- **`vercel.json`** — Vercel edge rewrites mapping the apex `/.well-known/*` discovery
  paths (where an RFC 8414/9728 client looks) back into the `/app/api/oauth` route. Must be
  an edge rewrite: a Next rewrite is rejected for out-of-basePath sources, and middleware's
  matcher is basePath-prefixed to `/app` so it never sees the apex.
- **`src/app/api/agents/v1/[transport]/route.ts`** — `withMcpAuth(createMcpHandler(...))`;
  tools call the shared save helpers with `session.user.id` (= google_id).
- **Migration** — `oauth_client`, `oauth_authorization_code`, `oauth_token` (replicated
  from the library's Postgres schema generator; accessed by the adapter's own pool).
- **Settings "Connector"** — since OAuth is one-click Connect, the panel is mostly
  **instructions** (server URL + per-client connect steps for Claude/ChatGPT/Gemini) +
  a **connected/disconnect** status (revoke the active grant → deletes `oauth_token`
  rows for this user; "one active connection" per the locked decision).

**Security (unchanged posture, plus AS specifics):** PKCE enforced by the library;
`authenticateUser` binds every grant to a real logged-in Atrium user (no confused
deputy); tools are write-only to the caller's own account; `save_link` reuses
`validatePublicUrl` (SSRF); shared rate limiter still required (the in-process one
won't hold on serverless); never log the bearer/authorization header.

### DISCOVERY GOTCHA — basePath /app breaks OAuth `.well-known` resolution

The single hardest part of making a real MCP client (Claude) connect. The connect
flow is: MCP `401` → `WWW-Authenticate: resource_metadata=…` → fetch
**protected-resource** metadata → read `authorization_servers[0]` (the AS identifier)
→ fetch **AS metadata** at the RFC 8414 URL derived from that identifier → DCR →
authorize → token. Claude does **not** fall back between well-known URL forms; if the
one it constructs 404s, the connection fails with "Couldn't register…" and the AS sees
zero traffic.

Two properties of this app collide:

1. **basePath `/app`.** Every route is under `/app`, but a client derives the AS
   metadata URL for identifier `X` per **RFC 8414 host-insertion**:
   `https://host/.well-known/oauth-authorization-server` + `X`'s path — always rooted at
   the **host apex**, never under `/app`. `@mcpauth/auth` only serves the doc at the
   path-**suffix** location (`/app/api/oauth/.well-known/…`), so the apex URL 404s.
2. **The library advertises the AS identifier from `issuerUrl` alone** (no `issuerPath`),
   which was the apex — but never served the doc there.

The two failed attempts (PR #196) — pointing the identifier at `/app/api/oauth` and
relying on the suffix location — didn't work because Claude uses host-insertion, not the
suffix. The **working** fix, in two parts:

- **`route.ts`:** advertise the **apex origin** as the AS identifier (`issuer` /
  `authorization_servers`), pin `resource` to the exact MCP URL. The identifier's RFC 8414
  URL is then the canonical no-path `https://host/.well-known/oauth-authorization-server`.
- **`vercel.json`:** an **edge** rewrite maps that apex `/.well-known/*` back into the
  `/app/api/oauth` route. It must be the edge layer — a Next rewrite errors on an
  out-of-basePath source, and middleware's matcher is force-prefixed to `/app` (verified
  in the compiled `middleware-manifest.json`) so it can never match the apex.

### DCR must register clients as PUBLIC (`none`)

Even with discovery + `/authorize` working, the **token exchange** failed for Claude with
`invalid_client: "Client not found."` Claude's DCR sends
`token_endpoint_auth_method: client_secret_post`, so `@mcpauth/auth` stores it as a
**confidential** client with a secret — but Claude is a **public** client (PKCE, sends no
secret at `/token`), and the library's `getClient()` returns `null` for a non-`none`
client whose secret is absent → the token endpoint reports "Client not found." Every
earlier e2e sent `token_endpoint_auth_method=none` explicitly, so only the public path was
tested (the prod `oauth_client` table had 9 clients but **0 codes / 0 tokens**). Fix
(`route.ts`): pre-process `POST /register` and force `token_endpoint_auth_method="none"` —
every MCP client registers PUBLIC (PKCE, no secret), the OAuth 2.1 / MCP-correct posture.
RFC 7591 §3.2.1 lets the AS override the requested method.

### CSP `form-action` must allow the consent redirect

The consent page (`/app/api/oauth/authorize`) submits a form that the server
302-redirects to the registered **client** callback (e.g.
`https://claude.ai/api/mcp/auth_callback`). Browsers enforce `form-action` across a form
submission's **redirect chain**, so the default `form-action 'self'` silently **blocks**
that cross-origin redirect — the browser hangs after "Allow" and the assistant never
receives the code (the `authorization_code` row is created and a 302 is returned, but no
`/token` call ever arrives). `next.config.ts` CSP uses **`form-action 'self' https:`** so
the consent form can reach arbitrary registered https client callbacks. `fetch()` does
not enforce `form-action`, so only a real-browser test catches this.

### Consent "Allow" must POST straight to `/app` (no apex 308 re-POST) — PR #285

@mcpauth/auth builds the consent form `action` from `issuerUrl` **without** Next's `/app`
basePath (`${origin}/api/oauth/authorize?…`), so submitting Allow POSTs to the **apex** and
relies on the next.config `/api/:path*`→`/app/…` **308** to bridge it — which makes the
browser **re-submit its POST body across a 308**. iOS Chrome (and some mobile networks)
fail that re-POST, producing a connection-level **"this site can't be reached"** with no
HTTP response and no error code, right after "Allow" (every GET before it targets `/app`
directly and works — that asymmetry is the tell). The `oauth/[...route]` dispatch therefore
**rewrites the consent form `action` to the absolute `/app/api/oauth/authorize` URL**, so
Allow is a single DIRECT POST (a direct POST there 302s straight to the client callback —
no apex, no 308, no body re-submission). Rule of thumb: **keep POST targets on `/app`; only
GET paths may rely on the apex→/app 308.** Guard: `oauth-authorize-error-page.test.ts`.

### Browser-facing `/authorize` errors are HTML, and the route logs (PR #285)

`/authorize` is the one AS endpoint a client points a **browser** at. When
@mcpauth/auth rejects the request it answers with a raw JSON body (`{"error":…}`); a
browser / in-app webview renders that as a dead "page unavailable / may have been
moved permanently" screen. The `oauth/[...route]` dispatch therefore renders
browser-facing `/authorize` errors (`Accept: text/html`, incl. thrown 500s) as a small
branded HTML page (`authorizeErrorPage`) with the reason + a link back to the app;
machine callers (`Accept: application/json`) and every other endpoint keep the untouched
OAuth JSON. It also logs `oauth.request` / `oauth.response{status}` /
`oauth.authorize_error{error,description}` (→ **Vercel logs**, the server `logger`
convention — the route previously emitted nothing, which is why #198–#200 were so hard
to pin down). Guard: `tests/unit/oauth-authorize-error-page.test.ts`.

### Discovery-document endpoints

Endpoint URLs inside the docs (`authorize`/`token`/`register`) stay under `/app/api/oauth`
— absolute URLs can live anywhere; only the **discovery documents** must sit at the apex.
`jwks_uri` is advertised but unconfigured (opaque tokens, no `MCPAUTH_PRIVATE_KEY`) — not
on the connect path, so it's left as-is. Verify with a client that walks the **full**
chain via host-insertion (scratch `discovery-chain.mjs`), not one that hits `/register`
directly — the direct test masked this for two rounds.

## Sources

- MCP Authorization spec — https://modelcontextprotocol.io/specification/draft/basic/authorization
- Connect to remote MCP servers — https://modelcontextprotocol.io/docs/develop/connect-remote-servers
- Claude — Get started with custom connectors — https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp
- Claude — Build custom connectors via remote MCP — https://support.claude.com/en/articles/11503834-build-custom-connectors-via-remote-mcp-servers
- Vercel `mcp-handler` — https://github.com/vercel/mcp-handler
- Vercel — MCP server support — https://vercel.com/changelog/mcp-server-support-on-vercel
- OpenAI — MCP and Connectors — https://developers.openai.com/api/docs/guides/tools-connectors-mcp
- Cursor — MCP docs — https://cursor.com/docs/mcp
- State of MCP clients (2026) — https://www.mcpbundles.com/blog/state-of-mcp-clients
- MCP OAuth pitfalls (account takeover) — https://www.obsidiansecurity.com/blog/when-mcp-meets-oauth-common-pitfalls-leading-to-one-click-account-takeover
