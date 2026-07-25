---
name: vercel-commit-author-email
description: "Vercel's GitHub deploy check fails if a commit's author email doesn't map to a GitHub account — the first-run `you@example.com` placeholder triggers it."
metadata:
  node_type: memory
  type: project
---

Vercel's GitHub integration **refuses to deploy a commit whose author email
doesn't map to a GitHub account**. The check shows up red as:

> Vercel — failure — "No GitHub account was found matching the commit author
> email address"

**Why this bites here:** the first-run checklist (AGENTS.md) tells you to run
`git config user.email "you@example.com"`. That placeholder maps to no GitHub
account, so every commit authored with it makes the Vercel check fail on the PR
(`mergeStateStatus: UNSTABLE`) even though the code/tests/build are fine. Bit
PR #39 — all 9 commits were `you@example.com`.

**How to apply:**
1. Before committing, set a real author email that maps to the repo owner's
   GitHub account: `git config user.email "willianscfa@gmail.com"` (and a sane
   `user.name`). Keep the `Co-Authored-By: Claude …` trailer.
2. If commits already landed with the placeholder, re-author the branch and
   force-push: `git rebase --committer-date-is-author-date --exec 'git commit
   --amend --no-edit --reset-author' main` then `git push --force-with-lease`.
   Content is unchanged (verify with an empty `git diff <old-tip> HEAD`).
3. Diagnosing CI from this VM: the GitHub token is **403 on the Checks API**
   (`gh pr checks` / `…/check-runs` fail), so GitHub Actions verdicts aren't
   readable here — but the **legacy commit-status API works**
   (`gh api repos/<o>/<r>/commits/<sha>/status`) and shows Vercel, and
   `gh pr view --json mergeStateStatus` (`CLEAN` = all checks green) is the
   reliable rollup.

Relates to [[project-first-run-setup]], [[vertex-tts]].
