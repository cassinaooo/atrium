---
name: run-with-logs
description: This skill should be used when the user asks to "start the dev server for testing", "spin up the app with auth disabled", "run the server with the inspector attached", or any time you need a Next.js dev server with `DISABLE_AUTH=true`, stdout captured to a file, and optionally `--inspect` enabled. Idempotent — restarts cleanly if a server is already running.
argument-hint: [inspect]
allowed-tools: [Bash]
---

# Run with Logs

Convenience wrapper for the dev-server-with-logging dance. Without this, every testing/debugging session starts with the same four shell commands.

## When to use

- Before running Playwright integration tests that need an authenticated home screen.
- Before invoking `/attach-debugger` (which requires `--inspect`).
- Whenever the user wants to look at server logs and the auto-started Playwright webServer hides them.

## Steps

1. **Start the server**. With inspector if the user mentioned debugging:
   ```bash
   INSPECT=1 .claude/skills/run-with-logs/scripts/run-with-logs.sh
   # or, no inspector:
   .claude/skills/run-with-logs/scripts/run-with-logs.sh
   ```

2. **Report back what the script printed**: log path, base URL, inspector URL (if applicable). The user often wants the log path so they can `tail -f` it.

3. **From here**, the typical follow-up is one of:
   - `BASE_URL=$(sed -n 's/^base_url: *//p' <<<"$(…)") npm run test:ui -- <spec>` — run integration tests against this server (the script prints `base_url:` on start; the port is per-working-tree, not :3000).
   - `/attach-debugger` — set a breakpoint in a running module.
   - `/adhoc-ui-screenshot` — drive the authenticated UI for screenshots.

## Env vars

| var | default | purpose |
|---|---|---|
| `INSPECT` | unset | `1` enables `NODE_OPTIONS=--inspect=127.0.0.1:9229` (worker lands on 9230). |
| `LOG` | `/tmp/server.log` | stdout/stderr go here. |
| `PORT` | random free port (per-working-tree) | Next dev port. Pin it to override. |

## Prerequisites

- **DB**: The dev server hits the local Supabase stack. Run `supabase start` before this if the containers aren't up (`supabase status` to check). Seed a test user for DISABLE_AUTH if needed — see AGENTS.md "Local development stack".
- **.env.local**: Must have `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and `AUTH_SECRET` set to local values (see `.env.test`).

## Notes

- The script kills any existing `next dev` process before starting. Safe to invoke repeatedly.
- `DISABLE_AUTH=true` is **always** set — the bypass is wired into `src/auth.ts`. To test the real auth flow (login page, redirects), don't use this skill — `npm run dev` directly is what you want.
- Log format is structured JSON (`src/lib/logger.ts`), so `jq` works:
  ```bash
  tail -f /tmp/server.log | grep -v '^>' | jq -r 'select(.level == "error")'
  ```

## See also

- `/attach-debugger` — pairs with `INSPECT=1` to set CDP breakpoints.
- `/adhoc-ui-screenshot` — assumes a server is already running (often via this skill).
