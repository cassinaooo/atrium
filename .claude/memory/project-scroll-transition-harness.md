---
name: scroll-transition-harness
description: Frame-accurate pixel harness for the reading-view follow-scroll + the FOLLOW_TAU_MS snappiness fix; how to prove scroll-feel changes with hard numbers.
metadata:
  type: project
---

Tooling + finding from `fix/sentence-transition-sluggish`. Relates to
[[project-sentence-highlight]] [[project-battery-optimization]]
[[project-mastbar-scroll-clearance]] [[project-continue-playback]].

**The harness lives in `scripts/scroll-perf/`** (committed; see its `README.md`). It
measures the reading-view "scroll-to the newly-spoken sentence" follow **frame by
frame, from PIXELS** — because reading a screenshot into a model / Gemini is not a
reliable pixel ruler (a hard-won rule here). It injects a pure-green marker glyph
(`#00e000`) on a tracked sentence + a red trigger-flash, captures **every painted
frame** via CDP `Page.startScreencast`, and locates both glyphs ALGORITHMICALLY
(`sharp` → raw RGB → topmost green row / red-in-corner). GOTCHA: screencast PNGs decode
to **3-channel RGB, not RGBA** — stride is `info.channels`, not 4. An in-page rAF
recorder (scrollTop + active sentence per frame) rides alongside and was cross-validated
against the pixels. `--cpu N` uses CDP `Emulation.setCPUThrottlingRate` (6 ≈ a mid phone
vs this VM) — **the scroll cost only shows under throttle**, which is where a real device
(and the user) actually felt it. Run against a **prod build** (`npm run start`, dev
`pg.ts` 500s on passage pages). Modes: `measure-scroll --mode auto|tap` (single
transition), `measure-listen` (many transitions, jank+latency profile), `run-trials`
(aggregate). `auto` is the faithful "sentence swap" (real playback, `/tts` stubbed with
`tests/integration/ui/fixtures/silence-20s.m4a`); `tap`'s marker-below-trigger geometry
is contaminated by post-tap playback — trust auto/listen.

**Finding (validated the user's claim, before fixing):** the "transition feels sluggish
after the battery pass (#273)" was **NOT a regression**. Before/after #273 the follow
easing was byte-for-byte identical (`TAU_MS=200`, `smooth-follow.ts` unchanged); latency
+ duration were statistically equal, and #273 made the motion **~10× smoother under CPU
load** (16.7%→1.7% frames >33ms in an 18s throttled listen — it removed the per-timeupdate
reader re-render + the always-on 60fps self-heal). The endpoints were always fine; the
real issue was a **pre-existing lazy easing TAIL**: at τ=200 a single per-sentence scroll
took ~550–660ms to settle, most of it crawling the last few px behind the
instantly-moved highlight (also where the near-zero-delta stutter frames cluster).

**Fix:** `FOLLOW_TAU_MS` (exported + unit-tested in `src/lib/smooth-follow.ts`, consumed
by `useSpokenScroll.ts`) lowered **200→110** (near `SEEK_TAU_MS=100`, the scrubber-drag
feel the owner already tuned). Measured: autonomous transition settle **~660→~322ms**,
throttled sustained-listen per-transition settle p95 **~690→~334ms**, with UNCHANGED
~70ms latency + frame smoothness, and FEWER frames per glide (cheaper — snappier ease =
less work, **not** a battery tradeoff).

**GOTCHA surfaced by the speedup (fixed same PR):** the follow loop self-stops when
idle (#273) and is re-woken by React COMMITS, but the playhead lives in an out-of-React
clock store — so a seek/scrub that moves the clock **while PAUSED** produces no commit
and the highlight/follow can go stale. A faster settle makes the loop stop sooner, which
turned this latent gap into a flaky `sentence-seek` highlight ("advances with playback",
line ~642 — a paused raw-`timeupdate` seek). Fix: `useSpokenScroll` now takes an optional
`clockSubscribe` (wired to `clock.subscribe`) and wakes the loop on any playhead move —
no-op while playing (already running), zero ticks while paused-idle (battery win holds),
one re-settle on a paused seek. If you touch the loop's stop/wake policy, keep this: a
playhead change must be able to wake it.

**Convention this set:** snappiness of the follow-scroll is a single owner-tunable knob
(`FOLLOW_TAU_MS`), guarded by a pure "responsiveness budget" unit test
(`followSettleMs`, tests/unit/smooth-follow.test.ts) that FAILS if the follow goes lazy
again (>~750ms settle) — so "make the scroll feel right" is a one-line, testable change,
not a hunt through the rAF loop.
