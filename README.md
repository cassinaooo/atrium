# Reader

A personal reading list app. Save links to read later, and keep text **snippets**
(pasted or shared rich text) to revisit, and **share** either with other people by
email. Four bottom-nav tabs: **Collection** (one merged list of links + snippets,
shown as *Articles* and *Passages*), **Inbox** (received shares — the `/shared`
route), **Archive**, and **Settings**.

> The UI vocabulary ("Article" = a saved link/item, "Passage" = a snippet,
> "Collection" = the merged home, "Inbox" = shared-with-me) is **labels only** —
> the tables, routes, types, and components keep their original names.

## Snippets

Snippets are text clippings — distinct from the reading list (articles to open) —
meant to be read or listened to via TTS.

- **Add:** tap the compose **FAB** on the **Collection** tab, then paste or type.
  Pasting rich content (bold, italic, headings, lists, blockquotes, links) keeps
  its formatting — the HTML is converted to Markdown for editing, and the original
  HTML is preserved as an immutable archive.
- **Three screens:** a card **list**, a read-only **viewer** (`/snippets/:id`) that
  shows the **rendered** snippet, and an **editor** (`/snippets/new`,
  `/snippets/:id/edit`) that edits the canonical Markdown with **syntax highlighting**,
  a **live Preview** tab, and a raw-HTML escape hatch. (The Markdown / Raw-HTML
  representations live only in the editor.)
- **Listen (text-to-speech):** the viewer's **▶ Play** button reads the snippet
  aloud (Gemini 3.1 Flash TTS via Vertex AI). The Markdown is flattened to plain
  spoken text first (no asterisks/hashes read aloud). The editor's **Speech** tab
  shows that spoken text and lets you tune it — edits are saved as an override
  (`speech_text`), and *Regenerate from Markdown* refills it from the body.
  - **Player:** a persistent bottom **mini-player** (play/pause + seek; status
    reads `{title} - {current}/{total}`) that keeps playing across tab navigation, with lock-screen / background
    controls (mediaSession). Built on a single shared `<audio>` + an MSE engine
    (native `<audio>` fallback) owned by a root-layout `PlayerProvider`.
  - **Paragraph playback + highlighting:** Play reads the snippet **paragraph by
    paragraph** — each paragraph is its own track, so the currently-playing
    paragraph is **highlighted** in the rendered text (tap a paragraph to jump
    there, scrub within one), and the screen **auto-scrolls** to the playing
    paragraph. Exact sync, no timing guesswork.
  - **Format — AAC in fragmented MP4** (`audio/mp4`). This is the one format
    that streams on **iOS 17.1+** (ManagedMediaSource) *and* Android (MediaSource)
    *and* plays in a native `<audio>`, so first-sound is ~1s on every platform.
    Encoded server-side by a vendored WebAssembly build of the `vo-aacenc`
    encoder (Apache-2.0) — pure WASM, no native binary / ffmpeg.
  - **Caching:** generated audio is stored in a private Supabase Storage bucket
    (`snippet-audio`), keyed by a hash of the spoken text + voice + format, so
    Gemini is called only once per unique content; editing the snippet changes
    the hash and regenerates. A cache hit is served buffered (Range-aware) and is
    near-instant.
  - **Streaming:** a cache *miss* streams fragmented-MP4 audio straight from
    Gemini's `streamGenerateContent` as it's generated, so playback starts in ~1s
    instead of waiting for the whole clip; the full result is teed into the cache
    as the stream finishes. (iOS native `<audio>`, which can't play a chunked
    stream, instead gets a buffered + Range response.)
  - **Auth:** needs `GOOGLE_APPLICATION_CREDENTIALS_JSON` set when deployed —
    terraform wires it in from Secret Manager (see `terraform/`); local dev uses
    gcloud Application Default Credentials. The route logs a per-request timing
    breakdown on the `snippet.tts` line (`vercel logs --json | jq`).
- **Storage:** Markdown is canonical and the only thing ever rendered (sanitized
  server-side). The pasted `raw_html` is archived to allow re-deriving the Markdown
  later, but is **never rendered** — see the column comment in the snippets migration.
- **Share Target:** sharing from another Android app routes by content — a bare URL
  goes to the Reading List, while text (or text mixed with a URL) opens a pre-filled
  new-snippet draft.
- **Archive:** snippets can be archived; they appear in the Archive tab in one
  combined stack with archived links — **most-recently-archived first**, the two
  types interleaved by recency. Snippets carry a **Snippet** badge, links a **Link**
  badge. Cards show a date in the lower-right — date added in the Links/Snippets
  tabs, date archived in the Archive tab.

## Sharing

Share any link or snippet with another person by email.

- **Send:** open a card's **⋯ menu** (on any list) → **Share**. A **Recent** row
  of people you've shared with before (avatar + name) sits above the email box —
  tap one to send **straight away** (no confirm step). Or type an email and
  confirm: if it maps to an account you'll see their **avatar** + *"Share with
  [Name]?"*; if not, *"[email] hasn't joined yet — we'll add this to their stack
  when they sign in."* Either way it just succeeds.
- **Copy, not a link:** the recipient gets their own **copy** — there's no ongoing
  sync, so your later edits or deletes don't propagate.
- **Pending shares:** sharing with an email that has no account yet **queues** the
  share; it appears in that person's **Shared with me** tab the first time they sign in.
- **Shared with me** (the 4th tab): received cards use the same chrome as the rest
  of the app (thumbnail, no type badge) and show the title and *"Shared by [Name]"*.
  The card's **⋯ menu** has **Move to Snippets/Links** to keep it (materializes a copy
  in your own tab) and **Remove** to discard it (the sender's original is untouched).
- **Accept, then listen:** once you **Move** a shared snippet into your own
  Snippets tab it plays like any other — and because the copy is identical
  content, playback is served from the existing audio cache, no regeneration.

## Settings & profile

- The top-right **avatar** opens a menu → **Settings** / **Sign off**.
- **Settings → Profile** lets you change your **display name**, which drives the
  avatar and the *"Shared by …"* attribution others see.

## Reordering

Both the **Links** and **Snippets** lists support **drag to reorder** — hold a
card and drag (fractional-index positions, persisted server-side). Holding is
now reorder-only; other card actions (share, archive, delete) live in the card's
**⋯ menu**.

## Installing as a PWA

Reader is installable as a Progressive Web App on Android and desktop Chrome.

**Android:** open the app in Chrome → tap the three-dot menu → **Add to Home screen**.

**Desktop Chrome:** visit the app → click the **⊕ install** icon in the address bar (or three-dot menu → **Cast, save, and share → Install page as app**).

Once installed, Reader opens in its own standalone window without browser chrome.

## Observability

Client-side **errors, product events, performance (Web Vitals), app lifecycle and
breadcrumbs** are captured through a single seam (`src/lib/telemetry.ts`) backed by
**Sentry**. It's **anonymous** (action names + bounded metadata only — never your
saved content) and **gated on `NEXT_PUBLIC_SENTRY_DSN`**, so without a DSN (local dev,
CI) it's a complete no-op. Events tag their Sentry **environment** (`development` /
`preview` / `production`) so streams stay separate, and **source maps** upload on Vercel
builds for de-minified stack traces. On deployments the Sentry env vars are provisioned
from Secret Manager via Terraform (`terraform/`). See the **Client instrumentation**
section in `AGENTS.md` for the full design.

## Stack

- **Next.js 16** (App Router, Node.js runtime)
- **Supabase** — Postgres database
- **NextAuth v5** — Google OAuth
- **Tailwind CSS v4**
- **Sentry** — client error/event/perf instrumentation (anonymous, env-gated)

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env.local
```

Fill in `.env.local`:

| Variable | Description |
|---|---|
| `AUTH_SECRET` | Random 32-char string — `openssl rand -base64 32` |
| `AUTH_GOOGLE_ID` | Google OAuth client ID |
| `AUTH_GOOGLE_SECRET` | Google OAuth client secret |
| `NEXT_PUBLIC_SUPABASE_URL` | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |
| `SUPABASE_SECRET_KEY` | Supabase service-role secret key |

### 3. Apply database schema

Run `supabase-schema.sql` against your Supabase project (SQL editor or CLI).

### 4. Start the dev server

```bash
npm run dev
```

Open [http://localhost:3000/app](http://localhost:3000/app) — the app lives under the `/app` base path (the apex is the separately-deployed landing page; see `docs/landing-page-deploy.md`).

---

## Running with Docker

The `docker-compose.yml` runs the app and all test suites in isolated containers.

```bash
# Start the dev server
docker compose up app

# Run individual test suites
docker compose --profile test run test-unit
docker compose --profile test run test-api
docker compose --profile test run test-ui   # requires app to be healthy first
```

Copy `.env.test.example` to `.env.test` before running Docker services:

```bash
cp .env.test.example .env.test
```

For the UI tests, fill in real Supabase + Google credentials in `.env.test`. Unit and API integration tests only need `AUTH_SECRET`.

---

## Testing

### Commands

| Command | Description |
|---|---|
| `npm run test` | Run all Vitest tests once |
| `npm run test:watch` | Watch mode |
| `npm run test:unit` | Unit tests only |
| `npm run test:api` | API integration tests only |
| `npm run test:ui` | Playwright UI tests (starts dev server automatically) |
| `npm run test:ui:headed` | UI tests with visible browser |
| `npm run test:ui:debug` | UI tests with Playwright Inspector |
| `npm run test:coverage` | Coverage report |
| `npm run test:debug` | Vitest with Node debugger (`--inspect-brk`) |

### First-time Playwright setup

Install the Chromium browser and system dependencies:

```bash
npx playwright install chromium
npx playwright install-deps chromium
```

### Test structure

```
tests/
├── setup.ts                      # env var defaults for test runs
├── unit/
│   └── positions.test.ts         # pure function tests (no I/O)
└── integration/
    ├── api/
    │   └── items-link.test.ts    # route handler tests (auth + db mocked)
    └── ui/
        ├── collection.spec.ts    # Playwright specs, grouped by feature DOMAIN
        ├── reading-view.spec.ts  #   (one file per domain; add tests to the
        └── audio-playback.spec.ts #  matching describe block — see AGENTS.md)
```

**Unit tests** have no external dependencies — run anywhere, instantly.

**API integration tests** import route handlers directly and mock `@/auth`, `@/lib/db`, and the rate limiter via `vi.mock`. They test the full request-handling logic (validation, SSRF guards, og: metadata fetch) without a running server or real database.

**UI integration tests** drive a real Chromium browser against the running Next.js dev server.

### Debugging in VS Code

`.vscode/launch.json` includes ready-to-use configurations:

- **Debug: Unit Tests** — pauses at breakpoints in unit test files
- **Debug: API Integration Tests** — same for API tests
- **Debug: Playwright UI Tests** — opens Playwright Inspector
- **Debug: Next.js Dev Server** — attaches Node debugger to the dev server
- **Attach to Debugger (port 9229)** — attach to any `--inspect` process

---

## Project structure

```
src/
├── app/
│   ├── api/
│   │   ├── items/            # GET — fetch all items
│   │   ├── items/link/       # POST — save a link (server-side og: metadata)
│   │   ├── items/reorder/    # POST — reorder items (fractional indexing)
│   │   ├── items/[id]/       # PATCH, DELETE — update or remove an item
│   │   ├── snippets/         # GET, POST — list / create snippets
│   │   ├── snippets/[id]/    # GET, PATCH, DELETE — view / update / remove a snippet
│   │   ├── snippets/[id]/tts/ # GET — snippet text-to-speech (cached / streamed)
│   │   ├── snippets/reorder/ # POST — reorder snippets (fractional indexing)
│   │   ├── snippets/drafts/[id]/ # GET — single-use share-target draft hand-off
│   │   ├── share/            # POST — Web Share target; routes URL→list, text→snippet
│   │   ├── shares/           # GET, POST — received feed / send a share by email
│   │   ├── shares/[id]/      # PATCH — accept / reject a received share
│   │   ├── shares/[id]/tts/  # GET — in-tab TTS for a shared snippet
│   │   ├── shares/recipient/ # GET — does an email map to an account? (+ name, avatar)
│   │   ├── shares/recipients/ # GET — the sender's recent share recipients (quick-pick)
│   │   ├── profile/          # GET, PATCH — read / update the user's display name
│   │   └── auth/[...nextauth]/ # NextAuth handler
│   ├── login/                # Login page (Google OAuth)
│   ├── snippets/             # /new, /[id] viewer, /[id]/edit editor (the /snippets list
│   │                         #   redirects to the merged Collection)
│   ├── (tabs)/               # Tab shell: page.tsx (Collection), archive/, shared/ (Inbox),
│   │                         #   settings/ — share one masthead + bottom nav
│   ├── api/collection/reorder/ # POST — cross-type reorder (writes collection_position)
│   └── page.tsx              # (tabs)/page.tsx — the merged Collection home
├── components/               # AddItemBar, CollectionList, CollectionRow (merged rows),
│                             #   MainNav (bottom nav), AppHeader (masthead),
│                             #   CardActionsMenu (3-dots), atrium-icons,
│                             #   SnippetEditor, SnippetView, ArchiveView,
│                             #   UserMenu, ProfileSettings, ShareSheet, Shared{Card,List}
├── context/
│   ├── ItemsContext.tsx      # Reading-list state (items, add, remove, toggleRead, reorder)
│   ├── SnippetsContext.tsx   # Snippets list state (load, archive, unarchive, remove, reorder)
│   ├── ShareProvider.tsx     # Owns the Share sheet (openShare); in the root layout
│   └── SharedContext.tsx     # "Shared with me" state (load, accept, reject)
└── lib/
    ├── db.ts                 # Supabase query functions (items + user profile)
    ├── snippets-db.ts        # Supabase query functions (snippets + drafts)
    ├── shares-db.ts          # Supabase query functions (create/claim/accept/reject shares)
    ├── share-payload.ts      # Snapshot an item/snippet into a share copy; email helpers (pure)
    ├── provision-user.ts     # Sign-in upsert + claim pending shares for the email
    ├── display-name.ts       # First-name attribution + avatar initial (pure)
    ├── tts.ts                # Snippet/share TTS: Vertex → AAC/fMP4 (server only)
    ├── fmp4.ts               # PCM → AAC-LC → fragmented MP4 (mp4-muxer; streaming + buffered)
    ├── aac-encoder.ts        # Wrapper over the vendored vo-aacenc WASM encoder
    ├── vendor/vo-aac.mjs     # Vendored AAC-LC encoder, vo-aacenc → WASM (Apache-2.0)
    ├── tts-http.ts           # Buffered + Range (206) audio/mp4 serving (native/iOS<17.1)
    ├── audio-cache.ts        # Content-addressed fMP4 cache in Supabase Storage
    ├── snippet-audio.ts      # Content-addressed TTS URL builder + QueueTrack type (client-safe)
    ├── markdown-segments.ts  # segmentMarkdown — split markdown into paragraph blocks (?seg=N)
    ├── speakable-text.ts     # Markdown → plain spoken text for TTS (marked + regex)
    ├── player-queue.ts       # Pure player-queue reducer (tracks/index; NEXT/PREV/ENDED/TRACK_CHANGED)
    ├── audio-engine.ts       # Playback engine: gapless MSE+MMS (Android + iOS 17.1+) / native fallback (client)
    ├── media-session.ts      # Lock-screen / background mediaSession wiring (client, pure-testable)
    ├── classify-share.ts     # Share-target URL-vs-text dispatch (pure)
    ├── html-to-markdown.ts   # Paste/share HTML → Markdown (turndown, no jsdom)
    ├── render-markdown.ts    # Markdown → sanitized HTML for the viewer (server, sanitize-html — no jsdom)
    ├── render-markdown-client.ts # Markdown → sanitized HTML for the editor live preview (browser DOMPurify)
    ├── markdown-sanitize.ts  # Shared tag/attr allow-list for both renderers
    ├── snippet-stats.ts      # Word count, listen estimate, title suggestion, preview
    ├── nested-radius.ts      # Concentric border-radius math (4px card anchor)
    ├── fetch-meta.ts         # Server-side og: tag + favicon fetch (no DOM, regex-only) — link + share routes
    ├── ssrf-fetch.ts         # SSRF-safe fetch with DNS pinning
    ├── validate-url.ts       # SSRF guard for user-supplied URLs
    ├── positions.ts          # Fractional indexing for item ordering
    ├── rate-limit.ts         # In-process sliding-window rate limiter
    ├── logger.ts             # Structured JSON logger (server → Vercel logs)
    ├── telemetry.ts          # Client telemetry seam — Sentry errors/events/vitals + PII scrub
    ├── lifecycle.ts          # App lifecycle + connectivity instrumentation (freeze/resume, online/offline)
    └── sentry-config.ts      # Shared Sentry on/off + environment decision (unit-tested)

# Client instrumentation entry points (Next.js conventions, repo root / src):
#   src/instrumentation-client.ts  — gated Sentry.init + offline transport + lifecycle + nav breadcrumbs
#   src/instrumentation.ts         — server/edge Sentry.init + onRequestError
#   src/app/{error,global-error}.tsx — React error boundaries that report to Sentry
```
