# Reader

A personal reading list app. Save links, PDFs, and EPUBs. Read them offline.

## Stack

- **Next.js 16** (App Router, Node.js runtime)
- **Supabase** — Postgres database + file storage
- **NextAuth v5** — Google OAuth
- **Tailwind CSS v4**
- **PWA** — offline reading via service worker + IndexedDB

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

Open [http://localhost:3000](http://localhost:3000).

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
        ├── login.spec.ts         # Playwright headless browser tests
        └── item-card.spec.ts     # ItemCard DOM assertions
```

**Unit tests** have no external dependencies — run anywhere, instantly.

**API integration tests** import route handlers directly and mock `@/auth`, `@/lib/db`, and the rate limiter via `vi.mock`. They test the full request-handling logic (validation, sanitization, SSRF guards) without a running server or real database.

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
│   │   ├── items/            # CRUD: GET, POST, PATCH, DELETE
│   │   ├── items/link/       # POST — save a link with extracted content
│   │   ├── items/file/       # POST — initiate file upload
│   │   ├── items/file/confirm/  # POST — confirm upload, create item
│   │   ├── items/reorder/    # POST — reorder items (fractional indexing)
│   │   ├── items/[id]/file-url/ # GET — signed download URL
│   │   ├── share/            # POST — Web Share API target
│   │   └── auth/[...nextauth]/ # NextAuth handler
│   ├── login/                # Login page (Google OAuth)
│   ├── read/[id]/            # Reader view (articles, PDFs, EPUBs)
│   └── page.tsx              # Home — reading list dashboard
├── components/               # AddItemBar, ItemCard, ItemList, LinkPreview
├── context/ItemsContext.tsx  # Global state + offline sync
└── lib/
    ├── db.ts                 # Supabase query functions
    ├── positions.ts          # Fractional indexing for item ordering (used by reorder API)
    ├── validate-url.ts       # SSRF guard for user-supplied URLs
    ├── extract.ts            # Server-side content extraction (Readability)
    ├── extract-client.ts     # Client-side content extraction fallback
    ├── offline-db.ts         # IndexedDB via Dexie
    ├── sync.ts               # Client ↔ server sync
    ├── rate-limit.ts         # In-process sliding-window rate limiter
    └── logger.ts             # Structured JSON logger
```
