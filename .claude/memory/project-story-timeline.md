---
name: project-story-timeline
description: "docs/story-timeline.md — the sourced product+process history of Atrium for blog material; where the good primary sources live (some fragile, PR-thread-only)"
metadata:
  type: project
---

`docs/story-timeline.md` (PR on branch `docs/story-timeline`) is a chronological, cited
history of the app for a blog post — 9 product phases + a parallel "process" story of the
AI-worker-fleet-on-a-disposable-VPS build. Every claim cites a reader-app PR #, operator
commit, `.claude/memory/` file, or GitHub issue.

**Where the good primary sources live (for anyone extending the story):**
- **Product arc:** `gh pr list --state all` (titles + `mergedAt`) + commit subjects + the
  ~90 `project-*.md` memory files (each a cited primary summary by the worker who did it).
- **Process arc:** the operator repo `cassinaooo/claude-vps-operator` — its `README.md`
  ("Gotchas (lessons learned the hard way)"), `BACKLOG.md` (security posture), and commit
  log — plus the `feedback-*.md` memory files here. (`gh` can't resolve the operator repo
  from a worker; clone it read-only over SSH instead.)
- **Incidents:** reader-app GitHub issues. #128–#131 = forced-alignment design bugs (rich
  bodies). #134/#148/#153/#157/#194/#215/#231/#233/#266 = auto-filed "Preview deploy
  failed" incident issues from the release pipeline.
- **FRAGILE / PR-thread-only (not in memory):** the abandoned live-tee alignment
  architecture (only fully in #144 body + [[project-full-streaming-clip]]); the 5-round
  MCP-OAuth "test harness kept lying" saga (#196–#200 bodies + [[project-mcp-connector]]);
  the TalkBack→Blink `font-size:0` chase (#192 body); the "Brazilian iOS user, nothing in
  Sentry" refine-durability incident (#93 body); the design bake-off rationale
  ([[project-ui-revamp-exploration]]). To reconstruct these, read the PR bodies — the
  one-line memory index entries don't carry the vivid detail.

**Publishing rules confirmed by owner (2026-07-26):** security = tell the hardening
JOURNEY only, do NOT enumerate still-open BACKLOG blast-radius items; identifiers = EXCLUDE
all specific IDs (GCP project id/number, Supabase project ref, Vercel team id, Stripe
product id, Tailscale IP, personal email/handle). Domains + secret NAMES are OK; values
never.

Related: [[project-full-streaming-clip]] [[project-mcp-connector]] [[project-colocate-synth-align]]
[[project-ui-revamp-exploration]] [[feedback-vercel-cli-autocreates-project]]
