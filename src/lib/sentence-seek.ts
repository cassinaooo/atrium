// Pure decision logic for resolving a pending sentence seek (used by the polling
// resolver in SnippetView). Extracted so the SUBTLE part is unit-tested.
//
// The gotcha it guards: a gapless clip's per-clip duration TRACKS bufferedEnd
// while the clip streams (see audio-engine clipDuration), so it GROWS, and
// `buffered >= duration` is trivially true mid-stream. Resolving then computes
// `target = frac * (tiny growing duration)` ≈ 0 and plays from the paragraph's
// FIRST sentence instead of the tapped one. So we only trust the duration — hence
// the sentence's start time — once it has STOPPED GROWING for `durStableMs`.

export interface SeekProbe {
  duration: number; // current clip's per-clip duration (s); may be NaN / growing
  buffered: number; // buffered seconds within the current clip
  onSeg: boolean; // the target clip is the one currently playing
  now: number; // monotonic clock (ms)
}

export interface SeekStability {
  lastDur: number; // last duration we saw (-1 = none yet)
  stableAt: number; // ms timestamp the duration last CHANGED
}

export interface SeekResolveOpts {
  durStableMs: number; // duration must hold steady this long to be "final"
  timeoutMs: number; // watchdog: force-resolve after this regardless
}

export const DEFAULT_SEEK_RESOLVE: SeekResolveOpts = { durStableMs: 400, timeoutMs: 12_000 };

export interface SeekResolveResult {
  stability: SeekStability; // updated stability bookkeeping to carry forward
  ready: boolean; // seek to the target now
  timedOut: boolean; // resolved via the watchdog (target may be approximate)
}

const DUR_EPSILON = 0.03;

export function evalSeekResolve(
  probe: SeekProbe,
  stability: SeekStability,
  startedAt: number,
  opts: SeekResolveOpts = DEFAULT_SEEK_RESOLVE
): SeekResolveResult {
  const durFinite = Number.isFinite(probe.duration) && probe.duration > 0;
  let { lastDur, stableAt } = stability;
  // Reset the stability window whenever the duration is unknown or changes (it
  // grows while the clip streams) — only a steady duration counts as final.
  if (!durFinite || Math.abs(probe.duration - lastDur) > DUR_EPSILON) {
    lastDur = durFinite ? probe.duration : -1;
    stableAt = probe.now;
  }
  const stable = durFinite && probe.now - stableAt >= opts.durStableMs;
  const fullyBuffered = durFinite && probe.buffered + 0.2 >= probe.duration;
  const timedOut = probe.now - startedAt > opts.timeoutMs;
  const ready = probe.onSeg && durFinite && ((fullyBuffered && stable) || timedOut);
  return { stability: { lastDur, stableAt }, ready, timedOut };
}
