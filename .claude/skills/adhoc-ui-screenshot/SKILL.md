---
name: adhoc-ui-screenshot
description: This skill should be used when the user asks for "screenshots of the app doing X", "walk through the UI and capture each step", "click through the preview modal and screenshot each tab", or any scripted multi-step Playwright flow that produces labelled screenshots. Use when the single-page /screenshot skill isn't enough because the scenario requires typing, clicking, navigating, or capturing multiple intermediate states.
argument-hint: <scenario description>
allowed-tools: [Bash, Read, Write, Edit]
---

# Ad-hoc UI Screenshot Flow

For multi-step UI scenarios that need a custom Playwright script. Output is a directory of labelled PNGs ready to be uploaded (`/upload-to-transfer`) or inspected (`/interpret-screenshot-with-gemini`).

## When to use vs related skills

- **`/screenshot <path>`** — one URL, one PNG. Use for "show me the home screen".
- **`/adhoc-ui-screenshot`** (this) — scripted interaction, N labelled PNGs. Use for "open the preview modal and screenshot each tab".
- **`/interpret-screenshot-with-gemini`** — interpret a PNG without loading it into context. Pipe outputs of either screenshot skill through this when you need to read the visual but don't need a thumbnail.
- **`/run-with-logs`** — almost always invoke this *before* this skill so the auth-disabled dev server is running with logs captured.
- **`/upload-to-transfer`** — for each PNG produced, get a signed share link.

## Steps

1. **Make sure the dev server is running with auth disabled** (the scripted flows assume an authenticated home screen):
   ```bash
   curl -s -o /dev/null -w "%{http_code}" http://localhost:3000 \
     || nohup env DISABLE_AUTH=true npm run dev > /tmp/server.log 2>&1 &
   ```

2. **Copy the template into a scratch file** and fill in the flow for the user's scenario:
   ```bash
   cp .claude/skills/adhoc-ui-screenshot/scripts/template.mjs /tmp/<task>.mjs
   ```
   The template documents the gotchas I have already hit:
   - Use `page.keyboard.type` (not `page.fill`) so React's `onChange` fires.
   - Use `getByRole({ name })` instead of `button[type=submit]` (the Sign out button also matches).
   - Viewport is Fold 6 unfolded at DPR 0.5 to keep PNG token cost low.

3. **Run it**:
   ```bash
   OUT_DIR=/tmp/<task>-snaps node /tmp/<task>.mjs
   ```

4. **Report the paths to the user.** Suggest they pair with `/upload-to-transfer` for a shareable link, or `/interpret-screenshot-with-gemini` if they want a Gemini-written description without paying Claude vision tokens.

## Notes

- Default viewport is Galaxy Z Fold 6 unfolded portrait (884×1104, DPR 0.5). Override via the `Browser context` block in the template if a different form factor is needed.
- For UI that needs DB-backed data (reading list, saved items), run `supabase start` first and ensure `.env.local` points at the local stack (see AGENTS.md). Seed a test user for DISABLE_AUTH if needed.
- The companion integration test `tests/integration/ui/readability.spec.ts` already supports `SCREENSHOT_DIR=…` for the readability flow specifically — prefer that over a fresh ad-hoc script when the scenario is already covered.
- **Playwright import in /tmp scripts**: The template's bare `import { chromium } from 'playwright'` only works from inside the project root. When running from `/tmp/`, use the full path and default import:
  ```javascript
  import pkg from '/home/claude/projects/reader-app/node_modules/playwright/index.js';
  const { chromium } = pkg;
  ```
  First-time setup: `npx playwright install chromium && npx playwright install-deps chromium`

**Typical chain:** `/run-with-logs` → `/adhoc-ui-screenshot` → `/interpret-screenshot-with-gemini` per shot (or `/upload-to-transfer` to share with the user).
