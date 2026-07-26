# Sentence-transition scroll harness

Frame-accurate measurement of the reading-view follow-scroll ("scroll-to the
newly-spoken sentence"), used to investigate/fix perceived transition lag.

## Why pixel-based
Reading screenshots into a model (or Gemini) is NOT a reliable pixel ruler. This
harness decides motion ALGORITHMICALLY: it injects a pure-green marker glyph
(`#00e000`) on a tracked sentence + a red trigger-flash, captures EVERY painted
frame via CDP `Page.startScreencast`, and locates each glyph by raw-pixel scan
(`sharp` → RGB → topmost green row / red-in-corner). The green-Y(t) curve is the
ground truth; an in-page rAF recorder (scrollTop + active sentence per frame) is
kept alongside and has been cross-validated against the pixels.

## Run
```bash
# one prod server per tree (DISABLE_AUTH), then:
node scripts/scroll-perf/measure-scroll.mjs --mode auto  --port <PORT> [--cpu 6]
node scripts/scroll-perf/measure-scroll.mjs --mode tap   --port <PORT> [--cpu 6]
node scripts/scroll-perf/run-trials.mjs --mode auto --port <PORT> --trials 6
node scripts/scroll-perf/measure-listen.mjs --port <PORT> --cpu 6 --secs 18
```
- `auto` = real playback; flashes t0 when the highlight reaches the tracked
  sentence (the faithful "sentence swap"). `tap` = tap-to-seek trigger.
- `--cpu N` = CDP CPU throttle (6 ≈ a mid phone vs this VM). The scroll cost only
  shows under throttle — that's where a real device (and the user) felt it.
- `measure-listen` spans MANY consecutive transitions (per-transition latency +
  settle + main-thread jank); use for continuous-listen smoothness.

Each run seeds a tall single-paragraph passage (`test-user`) and prints JSON
metrics: trigger→first-movement latency, transition duration/settle, frame
cadence/stutter.

## Key result (this branch)
Before/after #273 (battery pass): the scroll-to was NOT a regression — identical
latency/duration, ~10× smoother under CPU load. The real issue was a pre-existing
lazy easing TAIL (`FOLLOW_TAU_MS` was 200): endpoints fine, the motion crawled the
last pixels for ~350ms → "the transition lags". Lowering `FOLLOW_TAU_MS` 200→110
(`src/lib/smooth-follow.ts`) cut transition settle ~660ms→~320ms with unchanged
latency/smoothness and FEWER frames.
