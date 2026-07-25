---
name: finish-dont-defer
description: "Core working rule: never defer work to another PR — finish everything that comes up, then propose a split at the end. When stuck, iterate alternatives then ASK with options instead of deferring."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: ca9a4587-dd6c-4283-b179-7073c33e81e8
---

**Do NOT defer work to another PR / follow-up** (general rule, any session).
Finish attending to ALL tasks that surface during development — fixes,
improvements, upstream bugs found along the way — and only at the END propose
how to break the work up for convenience, review and safety. A "flagged for
follow-up" item is unfinished work, not a deliverable.

**Why:** deferrals scatter context and rarely get picked up; the user would
rather pay the cost now while the context is loaded, then decide the split
themselves.

**How to apply:**
- Keep a running list of everything that comes up mid-task; close each item
  before declaring done, or surface it explicitly as blocked-on-user-input.
- This INCLUDES workflow fixes: an error or issue encountered MORE THAN ONCE
  goes to memory — or better, fix the tool/skill/config so it can't recur.
- **When stuck or frustrated: STOP and ask for feedback instead of deferring.**
  First iterate on alternatives at least a couple of times to map the
  problem/solution space, then present considerations + options. The user
  likely has product preferences that lead to a better implementation.

Relates to [[feedback_centralize_changes]], [[workflow-efficiency]].
