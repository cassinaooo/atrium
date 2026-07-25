---
name: feedback-no-scratch-in-repo
description: "Never create scratch/helper files inside the shared repo working tree — a parallel agent's `git add -A` can sweep them into its commit"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 1a66c0ae-8a97-43d2-82cb-899a10b72b03
---

When doing exploratory/benchmark work, put ALL scratch files in an external dir
(e.g. `/home/claude/fa-bench`), NEVER in the repo working tree — not even a one-off
`.mjs` runner.

**Why:** This VM can host multiple agents on the SAME checkout. During a forced-alignment
benchmark I dropped `scratch-speakable.mjs` in the repo root to use the repo's `marked`.
The other worker (mid-fix) ran `git add -A && git commit`, which swept my untracked file
into their commit `1cba715`. No data was lost, but my scratch polluted their commit and
the branch.

**How to apply:** Keep scratch outside the repo. If you must run Node against the repo's
`node_modules`, run the script from the external dir with `NODE_PATH=<repo>/node_modules`
instead of placing the file in the repo. If you ever DO touch the repo tree, check
`git status` / `git ls-files <name>` before writing (a same-named tracked file means you'd
clobber it). Don't add/rm/commit on a branch another worker is actively using. See
[[feedback-merge-not-rebase]].
