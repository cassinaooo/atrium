---
name: feedback-stacked-pr-ci
description: "pull_request CI only fires for PRs based on main; retargeting a stacked PR's base does NOT trigger it — close/reopen does"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 71acb0c5-9ccf-4a7d-8962-8fa37314405d
---

ci.yml triggers on `pull_request: branches: [main]` — a stacked PR (base = another
feature branch) gets NO CI/Migration checks, only the push-triggered Preview deploy.

**Why:** two separate traps. (1) The branch filter skips non-main bases. (2) After
`gh pr edit N --base main`, CI STILL doesn't run — `pull_request` default types are
opened/synchronize/reopened, and a base edit is none of them.

**How to apply:** open stacked PRs with `--base main` from the start (diff includes
the parent PRs' commits until they merge — note it in the description), or after
retargeting fire the event with `gh pr close N && gh pr reopen N` (reopened IS a
default type). Don't confuse this with [[feedback-ci-not-triggering-means-unmergeable]]
(conflict case) — here `mergeable` is fine and an empty commit isn't needed.
