---
name: screenshot
description: This skill should be used when the user asks to "take a screenshot", "screenshot the app", "capture the home screen", "screenshot a page", or wants a visual capture of the running Next.js app. Starts the dev server if needed, runs Playwright to capture the page, and reports the output path.
argument-hint: [url-path]
allowed-tools: [Bash, Read]
---

# Screenshot

Capture a screenshot of the running app using Playwright.

## Arguments

Optional URL path to capture. Defaults to `/` (home screen).

Path given: $ARGUMENTS

## Steps

1. **Find this tree's app port** — `PORT=$(node scripts/worker-ports.mjs)` (per-working-tree, so agents don't collide on :3000). curl `http://localhost:$PORT` silently. If it fails, start it with `npm run dev &` (binds the same port) and wait until curl succeeds (max ~15s). The screenshot script defaults to this port on its own; pass `BASE_URL` to override.

2. **Determine the target URL** — if an argument was given, append it to `http://localhost:$PORT` (e.g. `/login`). Otherwise use `http://localhost:$PORT`.

3. **Run the screenshot script**:
   ```bash
   OUTPUT=/tmp/screenshot-$(date +%s).png node .claude/skills/screenshot/scripts/screenshot.mjs
   ```
   Pass `BASE_URL` if you need a specific URL:
   ```bash
   BASE_URL=http://localhost:3000/login OUTPUT=/tmp/screenshot-$(date +%s).png node .claude/skills/screenshot/scripts/screenshot.mjs
   ```

4. **Report the output path** to the user so they can use it with `/upload-to-transfer` if they want.

## Notes

- The script uses `waitUntil: 'networkidle'` so dynamic content settles before capture.
- Viewport emulates **Galaxy Z Fold 6** unfolded (884×1104 CSS px, `isMobile: true`, `hasTouch: true`) — the app's primary form factor.
- Captured at **deviceScaleFactor 0.5** (output ≈442×552 px) to keep screenshot token cost low. Pass `SCALE=1` (or higher) for a sharper image.
- If Playwright browsers aren't installed: `npx playwright install chromium`.

## See also

- `/run-with-logs` — start the dev server with `DISABLE_AUTH=true` so the screenshot lands on the authenticated home, not the login page.
- `/adhoc-ui-screenshot` — when one PNG isn't enough and you need to type/click/navigate through multiple states.
- `/upload-to-transfer` — turn the PNG into a 1-hour signed link to send to the user.
- `/interpret-screenshot-with-gemini` — get a text description of the PNG without spending Claude vision tokens.

**Typical chain:** `/run-with-logs` → `/screenshot` → `/upload-to-transfer`
