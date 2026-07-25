---
name: project-mastbar-scroll-clearance
description: Reading-view auto-scroll must clear the masthead FADE gradient; tap-to-seek scroll froze mid-screen (onScroll own-write recency + userAt); how to test deterministically
metadata:
  type: project
---

PR #225 (`fix/mastbar-scroll-clearance`). The reading-view masthead (`.masthead`)
paints a soft FADE below its box — `.masthead::after`, `linear-gradient(--paper →
transparent)`, **9px** tall, at `top:100%` (globals.css). It eases the header into the
content (both share `--paper`); it is the only visual boundary.

**The coupling / gotcha:** the follow-scroll auto-scroll anchor (`useSpokenScroll.ts`
`anchorOffset`) is measured from `getBoundingClientRect().bottom` of the masthead BOX,
which does NOT include the `::after` gradient (a pseudo-element extending 9px BELOW the
box). The old anchor `= box bottom + 8px` landed ~1px INSIDE the fade → the gradient
tucked under the highlighted sentence's top edge (~1px overlap, sub-pixel-subtle).

**Fix:** `readingScrollAnchor(topInset)` in `src/lib/smooth-follow.ts` =
`boxInset + MASTHEAD_GRADIENT_PX(9) + MASTHEAD_CLEARANCE_PX(5)`. Gradient height is a
CONSTANT mirroring the CSS, tied to it by `tests/unit/masthead-clearance.test.ts` (parses
`.masthead::after` height, asserts === `MASTHEAD_GRADIENT_PX`) — if you retune the fade in
globals.css, that guard fails so you retune the anchor too. The anchor feeds BOTH the
follow-scroll and scrubber-seek paths (shared `anchorOffset`). Measured settled clearance
below the fade: **−1.1px → +4.9px** on the passage screen. See [[project-sentence-highlight]].

**Tap-to-seek scroll froze mid-screen (2nd fix, PR #225 follow-up).** After the anchor
change, a tap that seeks ACROSS the screen eased partway then STOPPED halfway down. TWO
independent causes, both in `useSpokenScroll`, BOTH needed fixing:
1. The follow-scroll's OWN fast easing (a big tap jump moves >24px/frame) was misread by the
   `onScroll` listener as an EXTERNAL scroll — its `|get - lastWrite| <= 24` position check
   fails because the async scroll event lags our latest write — arming the multi-second
   external-scroll suspension (`EXTERNAL_SCROLL_IDLE_MS`). Fix: ALSO recognise our own
   in-flight scroll by RECENCY — a scroll within `OWN_SCROLL_SETTLE_MS`(120ms) of one of our
   writes is ours (new `scroller.lastWriteAt()`). TalkBack show-on-screen fires when we're
   idle (>120ms since a write) so it's still detected as external — `passage-sr.spec` stays green.
2. The tap's own `pointerdown` armed the 2s user-idle suspension (`userAt`); when the tap
   override cleared and playback advanced a sentence on, the follow froze. Fix: an active
   `ov` override (tap / sentence-seek / scrubber-release) is a deliberate JUMP, not a content
   scroll → `if (ov) userAt = -Infinity` (past the staged/seeking early-returns, so a genuine
   content scroll still suspends). Diagnose this class of freeze by dumping `{ov, dtUser:
   now-userAt, suppressed}` from the loop: `dtUser` NEGATIVE (~-3000) = `onScroll` armed
   `userAt = now + 3000` (cause 1); `dtUser` small-positive = the tap's pointerdown (cause 2).

**Testing the auto-scroll deterministically (hard-won):**
- The tap-freeze test needs REAL motion (not reduced) — cause 1 only bites the EASING path
  (a single reduced-motion write matches lastWrite, no misfire). Tap a sentence ALREADY in
  the viewport (no `scrollIntoViewIfNeeded` — that's a real external scroll that CORRECTLY
  arms the suspension and masks the bug). The stub's override oscillation self-recovers the
  freeze in ~0.8s, so measure the FIRST ~0.5s: buggy stays stranded (clearance ≈ +260px),
  fixed eases through (< +150px). A late-window measurement passes on both.
- The follow-scroll EASES (rAF, TAU 200ms) so timing-sampled positions are flaky. Under
  `prefers-reduced-motion: reduce` the hook SNAPS instantly to the anchor
  (`useSpokenScroll.ts` `if (reduced) scroller.set(target)`), so every frame sits EXACTLY
  at the target — deterministic. Set it with `await page.emulateMedia({ reducedMotion: 'reduce' })`
  in the test body; **`test.use({ reducedMotion })` did NOT apply** (verify with
  `matchMedia('(prefers-reduced-motion: reduce)').matches`).
- Only MIDDLE paragraphs anchor cleanly: paragraph 0/1's natural top can sit at scrollTop 0
  (can't scroll up to a lower anchor after the fix → clamped), and the LAST paragraphs are
  clamped by end-of-document (sit lower). Seed ~16 paragraphs, sample the active sentence
  across playback, filter segIdx in [2,10] and `top < gradientBottom+15`, take the MIN
  clearance = the anchor. Silence-fixture clips are short so playback advances fast; sample
  densely (~45ms). `mastbar-clearance.spec.ts`.

**Local-repro gotchas** (all already in other memories, bit here again): snippet pages
`/snippets/[id]` **500 in `next dev`** (pg.ts `toISOString`) AND the `GET /api/snippets`
list 500s too — home shows "empty collection". Must validate on a **PROD build**
(`npm run build` + `npm run start`). `next start`'s `next-server` CHILD survives killing the
npm parent and holds the port → `EADDRINUSE` + a half-overwritten `.next` serves corrupted
chunks (blank passage). Kill the actual listener: `fuser -k <port>/tcp`. See
[[feedback-local-devserver-flaky]] [[feedback-dont-kill-others-processes]] (kill only YOUR port).
