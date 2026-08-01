---
name: local-node26-jsdom
description: 4 red tests in playback-progress-event.test.ts are a LOCAL Node 26 artifact (built-in experimental localStorage shadows jsdom's), not a repo break — CI pins Node 20
metadata:
  type: feedback
---

`npm run test:unit` on the **darwin dev machine** (Node **v26.5.1**, 2026-08-01)
reports 4 failures in `tests/unit/playback-progress-event.test.ts`, all
`TypeError: Cannot read properties of undefined (reading 'clear')` on
`localStorage.clear()`. **This is not a regression and not your change.**

**Why:** Node 22+ ships its own experimental built-in `localStorage` global, which
is `undefined` unless the process gets `--localstorage-file`. Under vitest's jsdom
environment it **shadows jsdom's** `localStorage`, so the global resolves to Node's
inert one. The tell is a stderr line: `ExperimentalWarning: localStorage is not
available because --localstorage-file was not provided.`

CI pins **Node 20** (`.github/workflows/ci.yml`, both jobs), where jsdom's
`localStorage` wins and the file is green. `.claude/memory/reference-vm-toolchain.md`
documents Node 20 — it describes the Linux worker VM, not this Mac.

**How to apply:**
- Don't chase these 4, and don't "fix" them by editing the test — `src/lib/playback-progress.ts`
  reads **bare `localStorage`** too, so under Node 26 its `store()` returns null and
  every write silently no-ops. The test would still fail.
- Confirm any surprising local failure is pre-existing by stashing
  (`git stash push --include-untracked`) and re-running, before assuming it's yours.
  This cuts against the usual [[feedback-workflow-efficiency]] rule that main is
  green so a failure is probably yours — that rule assumes CI's toolchain.
- **When the repo's Node gets bumped past 20, this becomes a real bug**, not a test
  artifact: resume marks would stop persisting in any Node-side render path. The fix
  at that point is to read `window.localStorage` in `playback-progress.ts`'s `store()`
  rather than the bare global.
