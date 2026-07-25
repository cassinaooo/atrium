---
name: feedback-merge-not-rebase
description: "Integrate main with MERGE, never rebase; do not force-push (treat published branch history as immutable)."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: f6d42b65-61ba-4347-8f32-96ce68ddb8f7
---

**To pick up new `main` on a feature branch, use `git merge origin/main` — NOT
`git rebase`.** And **do not force-push.** Treat already-pushed branch history as
immutable: rewriting it (rebase + `--force`/`--force-with-lease`) is off-limits
even when it "works," because the user's normal workflow doesn't grant force-push
and merge keeps shared history intact.

**How to apply:** when a PR branch is behind main, `git fetch origin main` then
`git merge origin/main`, resolve conflicts in a merge commit, and `git push`
(plain, fast-forward of the remote). Never `git rebase origin/main` on a pushed
branch; never `git reset --hard` + force-push to "clean up."

**Why:** the user said so (2026-06-14, after I rebased+force-pushed PR #94). The
force-push happened to succeed here, but the policy is merge-only going forward.

Relates to [[finish-dont-defer]].
