---
name: workflow-efficiency
description: "Maintain test/CI performance as a first-class concern; main is kept green (user rarely merges red PRs), so a failing test is almost certainly YOUR change."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: ca9a4587-dd6c-4283-b179-7073c33e81e8
---

**Maintain workflow efficiency, especially around test and CI performance.**
Treat suite runtime and CI wall-clock as things to protect while adding
features: prefer the fast paths (unit/api locally, `npm run test:ui:full`
prod mode for full runs), don't add slow or flaky tests, and when a tool or
check wastes time repeatedly, fix it rather than re-paying the cost.

**Main is kept green.** The user rarely merges red PRs to main, so a failing
test is almost certainly caused by the current change — do NOT assume or
hunt for a pre-existing failure, and don't dismiss a red check as flake
without evidence.

**Why:** velocity compounds; a slow suite or a tolerated flake taxes every
future iteration.

**How to apply:** profile before optimizing (`/perf-profile`), keep CI green
before declaring done, and fold recurring friction into memory or tooling
fixes (see [[finish-dont-defer]]).
