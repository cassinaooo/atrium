---
name: feedback-vercel-cli-autocreates-project
description: "vercel CLI + --yes in an UNLINKED clone auto-creates and GIT-CONNECTS a project named after the cwd — its failing builds turn every PR red; deletion is owner-only"
metadata:
  type: feedback
---

Running `vercel env pull --yes` (or ls/curl with --yes) in an unlinked directory made
the CLI CREATE a new Vercel project named after the cwd (`marketing-attribution`,
2026-07-16 17:03) and git-connect it to the repo. It then attempted a git build on
every push and failed (no env/config), stamping a red "Vercel – <cwd>" status on all
PRs pushed after creation (#242, #244) even though every GitHub Actions check was green.

**Why:** `--yes` auto-confirms the CLI's implicit "Set up and link?" flow; in a fresh
worker clone there's no `.vercel/`, so it creates rather than links.

**How to apply:** before ANY vercel CLI call in a worker clone, check `.vercel/
project.json` exists and names `reader-app`; if not, `vercel link --project reader-app
--yes` FIRST (link is safe) or pass `--deployment <url>` forms that don't link. Never
let --yes answer a setup prompt. Cleanup of an accidental project (`vercel project rm` /
`vercel git disconnect`) is permission-DENIED for agents — hand it to the owner
(dashboard → project → Settings → Delete project), then push a fresh commit to affected
branches so the stale failing status drops off the PR head.
