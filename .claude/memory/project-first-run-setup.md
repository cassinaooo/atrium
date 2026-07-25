---
name: project-first-run-setup
description: Required first-run steps on a fresh VM or new clone — missing any of these causes confusing failures
metadata: 
  node_type: memory
  type: project
  originSessionId: 78f1493b-d643-44fd-af08-06ecee94742b
---

On a fresh VM, four things must be done before any dev/test work:

1. `npm install` — `next` won't be in PATH without it; dev server fails immediately
2. `npx playwright install chromium` — screenshot and UI-test skills fail with "Executable doesn't exist"
3. `git config user.email / user.name` — commits fail with "Author identity unknown"
4. Create `.env.local` and `.env.test` from `.env.example` / `.env.test.example` + values from `supabase status`

**Why:** These prerequisites aren't enforced by any script and aren't obvious from the error messages.

**How to apply:** If any dev-server, screenshot, commit, or test command fails early in a session, run through this checklist before investigating further.
