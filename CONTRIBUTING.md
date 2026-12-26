# Contributing to Atrium

Thanks for your interest in contributing to Atrium!

## Local development setup

### Prerequisites
- **Node.js 20** (CI pins Node 20; Node 22+ has an experimental global `localStorage` that shadows jsdom in `tests/unit/playback-progress-event.test.ts`)
- **Docker** + **[Supabase CLI](https://supabase.com/docs/guides/local-development)** (for UI/DB integration tests and local dev)
- **Python 3.11** (only if working on `services/aligner/`)

### Quick start

```bash
npm install
npx playwright install chromium

supabase start
cp .env.example .env.local
# Copy API URL, Publishable/Anon key, Secret/Service Role key, and DB URL
# from `supabase status` into .env.local

DISABLE_AUTH=true npm run dev
```

Open [http://localhost:3000/app](http://localhost:3000/app).

## Running tests

Before opening a pull request, run the fast verification suite:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:api
```

- **Unit tests** (`tests/unit/`) and **API integration tests** (`tests/integration/api/`) mock external services and need no running database.
- **Direct-Postgres parity tests** (`npm run test:db`) and **Playwright UI tests** (`npm run test:ui` or `npm run test:ui:full`) require `supabase start`.
- **Aligner unit tests** (torch-free):
  ```bash
  cd services/aligner
  pytest tests/test_normalize.py tests/test_fold.py tests/test_confidence.py tests/test_config.py tests/test_streaming_online.py tests/test_pcm_storage.py tests/test_encode.py tests/test_tts.py tests/test_inflight.py tests/test_audio_storage.py
  ```

## Guidelines

- **Mobile-first form factor:** Primary viewport is 884×1104 portrait (touch-first).
- **No `jsdom` in `src/`:** Server routes must stay `jsdom`-free (`tests/unit/no-jsdom-in-src.test.ts` enforces this).
- **Direct Postgres for table access:** Write new SQL queries against `src/lib/pg.ts` (keep `createServiceClient()` for Supabase Storage only).
- **Backward-compatible migrations:** Destructive migrations are checked by `scripts/check-destructive-migrations.sh`.
- **UI test structure:** Add Playwright tests to the matching domain file under `tests/integration/ui/` rather than creating new top-level spec files.

See [`AGENTS.md`](AGENTS.md) for deep architecture invariants and conventions.
