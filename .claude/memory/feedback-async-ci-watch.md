---
name: feedback-async-ci-watch
description: "Don't block the session foreground-watching CI; poll in the background so the user's queued messages aren't stranded"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: e3bddde2-32ff-41f3-9535-0d01d326f452
---

After pushing, do NOT run a long foreground `gh run ... --watch` / poll loop to
wait for CI green — it blocks the session for the full 5–6 min `ui`-job runtime,
and while it's blocked the user's queued messages "go into the void" (they pile up
and only get processed after the command returns, so the user feels ignored).

**Why:** the user explicitly called this out — watching CI synchronously is the
single biggest source of dead session time in this project, and it silently
swallows their interleaved messages.

**How to apply:** run the CI poll **in the background** (`Bash` with
`run_in_background: true`) so control returns immediately and you can handle
whatever the user sends next; you'll be notified when the poll command exits. Tell
the user CI is running and that you'll report when it's green, then keep working /
stay responsive. Only foreground-wait if the user explicitly asks you to block on
it. (CI here only runs on PRs targeting `main` — see [[project-ci-cd-pipeline]] —
and the fast `checks` job is the early signal; the `ui` job is the slow one.)
Relates to [[feedback-workflow-efficiency]].
