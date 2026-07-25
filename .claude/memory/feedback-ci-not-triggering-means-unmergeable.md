---
name: feedback-ci-not-triggering-means-unmergeable
description: "pull_request CI not firing on a push = PR is unmergeable (conflicts), NOT a benign GitHub flake — fix mergeability, don't spam empty commits"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 986818a4-695c-4cf3-8818-4e2c677d7d06
---

When the `pull_request`-triggered workflows (`CI`, `Migration dry-run`) do **not**
appear for a new push — while only the `push`-triggered `Preview deploy` runs — the PR
is in a **non-mergeable state**. GitHub can't build the test-merge ref
(`refs/pull/N/merge`), so `pull_request` workflows have no merge commit to run against
and never trigger. The tell: `gh pr view <N> --json mergeable,mergeStateStatus` stays
`UNKNOWN` or reads `CONFLICTING`.

**There is NO benign "GitHub sometimes skips the run, re-trigger with an empty commit"
flake.** That was a wrong note I had saved; the user corrected it. An empty commit does
nothing because the underlying state (unmergeable) is unchanged.

**Why:** the owner treats CI-not-firing as a hard signal that the branch conflicts with
its base.

**How to apply:** when pull_request CI is missing on a push, diagnose mergeability
first — `gh pr view <N> --json mergeable,mergeStateStatus` and
`git fetch origin <base> && git merge --no-commit --no-ff origin/<base>` (then
`git merge --abort`). If it conflicts, resolve by merging the base IN
(`git merge origin/main`, per [[feedback-merge-not-rebase]]) and push — that both fixes
the conflict and forces GitHub to recompute the merge ref so CI fires. Do not spam empty
commits.
