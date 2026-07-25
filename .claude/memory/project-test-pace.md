---
name: project-test-pace
description: "test-pace cookie shrinks the SR lead-in beat to 250ms for the UI suite (PR #271) — where it applies, where it MUST NOT, and the #201 tap-race + zombie-server gotchas from the pacing campaign"
metadata: 
  node_type: memory
  type: project
  originSessionId: 9d47d904-de2f-4c84-af35-9352ae2bb909
---

PR #271 paced the UI suite's audio wall-clock. Facts future workers need:

**The seam.** `src/lib/test-pace.ts` (`isTestPace()`, mirror of the test-alignment
cookie) + ONE call site in SnippetView: a `test-pace=1` cookie shrinks the SR
lead-in beat (the ~1s setTimeout before EVERY playback start — the single biggest
audio-suite cost, ~60-90 beats/run, immune to playbackRate) to
`TEST_PACE_LEAD_IN_MS = 250`. Specs opt in via `pace(context, {speed?})` in
`_fixtures.ts`; `{speed:3}` presets the app's REAL `playback:speed` localStorage
(3 = app max) where a spec waits on actual clip PROGRESS.

**250ms is load-bearing — do NOT shrink it.** The beat must outlast the async
pause-event drain: `startWithLeadIn` pause()s then resumes on the timer, and if
the beat undercuts the drain the late `onPaused` clobbers the resume → playback
sticks paused (#201). 50ms flaked ~30% serially.

**Where pacing must NOT apply** (each is a measured decision, not style):
- `passage-sr` — the beat is the owner-specified product behavior.
- the playback speed-control describe — asserts the 1× default.
- the two `continue-playback` beat tests — they assert the REAL beat; the file's
  cookie is overridden OFF inside them (`document.cookie="test-pace=0"` via a
  later addInitScript, which wins).
- `mastbar-clearance` — paced was NET SLOWER (13s→18s: the early tap lands
  mid-follow and come-to-rest sampling runs longer than the beats saved).
- no `speed:3` on the queue journey — at 3× the whole 2-clip queue finishes
  mid-test under the resume-mark poll. 0.5s-fixture specs also skip speed
  (clip ends ~170ms at 3× → "wait until playing" races the end).

**The #201 tap-race is a TEST pattern, not just an engine quirk:** any spec doing
RAPID paragraph taps must poll `!audio.paused` between taps — a tap whose pause
lands during the prior beat's pause→resume drain gets clobbered. This flaked the
queue journey ~1/3 of serial runs even UN-paced at the real 1s beat (fixed in
#271 with inter-tap playing-polls). Extends [[feedback-audio-test-leadin-flake]].

**Numbers (idle 4-core box, prod build):** serial test-sum 327→286s, W4 wall
137→126s, projected CI Run-UI-tests ~212→~195s. Suite bimodal: page-load floor
~0.5-0.8s/test; audio tests 2-6s (now mostly real machinery, not the beat).

**Campaign gotchas (cost real hours):**
- A killed `next start` can leave a ZOMBIE next-server that `lsof -ti :port`
  MISSES but `ss -ltnp` finds — it keeps serving the OLD build with 200s while
  the new server dies EADDRINUSE, and after a rebuild swaps `.next` under it
  every page load breaks → ALL tests fail. Health-check by killing via
  `ss`-found pid + verifying the port truly free before restart.
- `settings-flags` terminal-actions test: NEVER snapshot a control count on the
  Settings screen — sections mount controls asynchronously after fetches (the
  MCP Copy button bit CI even with subscription-status + mcp-status pinned).
  Assert order atomically: `expect.poll(evaluateAll → testids.slice(-2))`
  toEqual [signout, delete-account] (fixed in #271; was ~25% flaky).

Relates to [[project-ui-test-domains]], [[project-playwright-parallel]].
