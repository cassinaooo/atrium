# Atrium

**Listen to the things you meant to read.**

Atrium is a mobile-first reading and listening Progressive Web App (PWA) for saving passages and articles, listening to them with streaming Gemini text-to-speech and sentence-level highlighting, reading offline, and importing directly from AI assistants via MCP.

<p align="center">
  <img src="landing/media/patio11-poster.jpg" alt="Atrium reading view with sentence-level read-along highlighting and scrubber" width="260" />
  &nbsp;&nbsp;&nbsp;
  <img src="landing/media/screenreader-poster.jpg" alt="Atrium screen-reader focus and synchronized audio playback" width="260" />
</p>

> **How Atrium is built & operated:** Atrium was built iteratively with autonomous Claude Code workers using our companion open-source harness: [`cassinaooo/claude-vps-operator`](https://github.com/cassinaooo/claude-vps-operator). Architectural invariants and agent notes live in [`AGENTS.md`](AGENTS.md) and [`.claude/memory/`](.claude/memory/).

---

## Key Features

- **Passages & Collection:** Paste rich HTML or Markdown (converted automatically to clean Markdown via Turndown; original HTML archived without rendering), organize into **Lists**, drag-to-reorder with fractional indexing, and archive.
- **Streaming Text-to-Speech (~1s time-to-first-audio):**
  - Powered by **Gemini TTS on Vertex AI**, streamed server-side as **AAC in fragmented MP4 (`audio/mp4`)** using a vendored pure-WASM build of `vo-aacenc` (Apache-2.0) + `mp4-muxer` — no native `ffmpeg` binary needed on Vercel.
  - Plays seamlessly via gapless MSE (`MediaSource` on Android/desktop, `ManagedMediaSource` on iOS 17.1+) with buffered Range (`206`) native `<audio>` fallback, lock-screen `MediaSession` controls, and persistent cross-tab mini-player.
  - Content-addressed audio cache in Supabase Storage (`snippet-audio`), keyed by spoken text + voice + format.
- **Sentence Highlighting & Forced Alignment:**
  - Tap any sentence to jump straight there, scrub within a paragraph, and auto-scroll while listening.
  - Optional Python/PyTorch forced-alignment microservice ([`services/aligner/`](services/aligner/)) delivers exact per-sentence timestamps and co-located synthesis on Cloud Run; without it, Atrium falls back cleanly to spoken-length estimates.
- **AI Refine:** Prepare messy web pastes, tables, or code snippets for listening while preserving original prose (with custom instructions and one-tap revert).
- **Offline PWA:** Download any passage (audio + alignment markers + app shell) to listen completely offline via Service Worker + Cache API, plus Android Web Share Target support.
- **Sharing & Inbox:** Share passages, links, or lists by email or claimable short link, with optional Web Push notifications.
- **Screen-Reader First:** Designed and validated for TalkBack / screen-reader users (see [`docs/screen-reader-experience.md`](docs/screen-reader-experience.md) and [`docs/accessibility-audit.md`](docs/accessibility-audit.md)).
- **Native MCP Connector:** OAuth 2.1 Model Context Protocol server (`/app/api/agents/v1/mcp`) so Claude, ChatGPT, Gemini, and other MCP clients can save and organize passages in your library (see [`docs/mcp-connector.md`](docs/mcp-connector.md)).

---

## Architecture & Stack

- **Web App:** Next.js 16 (App Router, Node.js runtime, `basePath: "/app"`), React 19, Tailwind CSS v4, XState, Zustand
- **Database & Storage:** Postgres (direct pooled connection via `node-pg` in [`src/lib/pg.ts`](src/lib/pg.ts)) + Supabase Storage (content-addressed `.m4a` audio cache)
- **Auth:** Auth.js / NextAuth v5 (Google OAuth; `DISABLE_AUTH=true` stub for local dev/testing)
- **Optional TTS & Refine:** Vertex AI Gemini (`src/lib/vertex-auth.ts`, `src/lib/tts.ts`, `src/lib/refine.ts`)
- **Optional Forced Aligner:** Python 3.11 + PyTorch microservice ([`services/aligner/`](services/aligner/))
- **Optional Infrastructure as Code:** Unified Terraform stacks in [`terraform/`](terraform/) (`bootstrap/` for GCP owner IAM + `app/` for Vercel/Cloudflare/Cloud Run)

---

## Quick Local Setup

### Prerequisites
- **Node.js 20** (recommended — matches CI)
- **Docker** + **[Supabase CLI](https://supabase.com/docs/guides/local-development)**

### 1. Install dependencies & start local Supabase

```bash
npm install
supabase start
```

`supabase start` applies all migrations in `supabase/migrations/` and seeds stub test users (`supabase/seed.sql`).

### 2. Configure `.env.local`

```bash
cp .env.example .env.local
```

Run `supabase status` and copy the local values into `.env.local`:
- `DATABASE_URL` ← `DB URL`
- `NEXT_PUBLIC_SUPABASE_URL` ← `API URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` ← `Publishable key` (or `anon key`)
- `SUPABASE_SECRET_KEY` ← `Secret key` (or `service_role key`)
- `AUTH_SECRET` ← `openssl rand -base64 32`
- `DISABLE_AUTH=true` (skips Google OAuth locally)
- `DISABLE_BILLING=true` (unrestricted full access without Stripe)

### 3. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000/app](http://localhost:3000/app).

---

## Self-Hosting Guide

Atrium is designed so every external service beyond **Postgres/Supabase + Google OAuth** is cleanly optional.

### Required Environment Variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string (on Supabase, use the Supavisor transaction pooler on port `6543`) |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable/anon key |
| `SUPABASE_SECRET_KEY` | Supabase secret/service-role key (used for Storage bucket access) |
| `AUTH_SECRET` | Random 32+ byte secret (`openssl rand -base64 32`) |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Google OAuth client credentials (register `<your-origin>/app/api/auth/callback/google` as an Authorized Redirect URI) |

### Optional Features & Environment Variables

| Feature | Variables | Behavior When Unset |
|---|---|---|
| **Billing off (self-hosting)** | `DISABLE_BILLING=true` | Set `DISABLE_BILLING=true` to grant every user unrestricted access and hide the Settings → Subscription card. |
| **Brand & Legal Identity** | `NEXT_PUBLIC_APP_DOMAIN`, `NEXT_PUBLIC_LEGAL_CONTACT_EMAIL`, `NEXT_PUBLIC_SHORT_LINK_ORIGIN` | Defaults to `example.com` / `privacy@example.com`. |
| **Vertex AI TTS & Refine** | `GOOGLE_APPLICATION_CREDENTIALS_JSON`, `VERTEX_PROJECT_ID`, `VERTEX_LOCATION` | Reading/saving/editing work normally; Play & Refine require Vertex AI credentials. |
| **Forced Sentence Alignment** | `ALIGNER_URL`, `NEXT_PUBLIC_ALIGNMENT_ENABLED=true` | Falls back cleanly to spoken-length sentence timing estimates. |
| **MCP Connector** | `MCP_AUTH_SECRET`, `MCP_ISSUER_URL` | App runs fine; MCP OAuth endpoints activate when `MCP_AUTH_SECRET` is set. |
| **Web Push Notifications** | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Complete no-op without VAPID keys (`npx web-push generate-vapid-keys`). |
| **Stripe Subscriptions** | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `STRIPE_LIVE_PRODUCT_ID`, `STRIPE_SANDBOX_PRODUCT_ID` | Billing routes inert without keys (use with `DISABLE_BILLING=true` when self-hosting). |
| **Sentry Telemetry** | `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_DSN`, `SENTRY_CI_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | Complete no-op & tree-shaken out of client bundles when unset. |
| **PostHog Analytics** | `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST` | Complete no-op & tree-shaken out when unset. |
| **Static Landing Page** | `LANDING_ORIGIN` | When unset, `/` redirects straight into `/app` and Sign Off lands on `/app/login`. |

See [`.env.example`](.env.example) for full variable documentation and [`terraform/README.md`](terraform/README.md) for Infrastructure-as-Code deployment with Vercel, Cloudflare, and GCP.

---

## Testing

```bash
npm run lint           # ESLint
npm run typecheck      # TypeScript (tsc --noEmit)
npm run test:unit      # Vitest unit tests (no DB required)
npm run test:api       # Vitest API route tests (mocked auth/DB)
npm run test:db        # Direct-Postgres parity tests (requires `supabase start`)
npm run test:ui        # Playwright UI tests against dev server (requires `supabase start`)
npm run test:ui:full   # Production build + parallel Playwright suite (mirrors CI)
```

For Docker-based test execution, see [`docker-compose.yml`](docker-compose.yml).

---

## License & Third-Party Notices

- Atrium is licensed under the **[MIT License](LICENSE)**.
- Vendored AAC-LC WebAssembly encoder (`src/lib/vendor/vo-aac*`): derived from VisualOn `vo-aacenc`, licensed under the **Apache License 2.0** (see [`src/lib/vendor/NOTICE`](src/lib/vendor/NOTICE) and [`src/lib/vendor/README.md`](src/lib/vendor/README.md)).
- Landing page typeface (`landing/media/fonts/source-serif-4-*.woff2`): Source Serif 4 by Adobe, licensed under the **SIL Open Font License 1.1** (see [`landing/media/fonts/OFL.txt`](landing/media/fonts/OFL.txt)).
