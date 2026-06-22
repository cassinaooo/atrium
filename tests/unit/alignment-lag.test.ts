import { describe, it, expect } from "vitest";
import { emptyMarks, observeMarks, shouldEmit, lagEvent } from "@/lib/alignment-lag";

// The pure milestone-folding + event-shaping behind the `align.lag` benchmark. The hook
// (useAlignmentLag) only supplies `now`/observations; all the timing math lives here.

describe("alignment-lag", () => {
  // Default observation; override per step. cached defaults cold.
  const obs = (o: Partial<Parameters<typeof observeMarks>[1]> & { now: number }) => ({
    audioReady: false, cached: false, hasPartial: false, allDerived: false, isFinal: false, ...o,
  });

  it("stamps each milestone ONCE at its first observation (sticky, monotonic)", () => {
    let m = emptyMarks(1000);
    m = observeMarks(m, obs({ now: 1200, audioReady: true }));
    expect(m.audio).toBe(1200);
    // a later observation must NOT move the already-set audio stamp.
    m = observeMarks(m, obs({ now: 1500, audioReady: true, hasPartial: true }));
    expect(m.audio).toBe(1200);
    expect(m.firstPartial).toBe(1500);
    // all-starts-derived at 1800, canonical at 3000.
    m = observeMarks(m, obs({ now: 1800, audioReady: true, hasPartial: true, allDerived: true }));
    m = observeMarks(m, obs({ now: 3000, audioReady: true, hasPartial: true, allDerived: true, isFinal: true }));
    expect(m.allDerived).toBe(1800);
    expect(m.final).toBe(3000);
  });

  it("captures cache state at the AUDIO-ready moment, not later (sticky)", () => {
    let m = emptyMarks(0);
    // audio goes ready while this clip is a cache hit → captured true.
    m = observeMarks(m, obs({ now: 100, audioReady: true, cached: true }));
    // a later tick where the active clip flag flips (different seg active) must NOT change it.
    m = observeMarks(m, obs({ now: 500, audioReady: true, cached: false, allDerived: true }));
    expect(m.cachedAtAudio).toBe(true);
    expect(lagEvent(0, m, false).cache).toBe("hit");
  });

  it("does not emit until BOTH audio is known AND alignment reached all-derived (or exhausted)", () => {
    let m = emptyMarks(0);
    expect(shouldEmit(m, false)).toBe(false); // nothing yet
    m = observeMarks(m, obs({ now: 100, allDerived: true }));
    expect(shouldEmit(m, false)).toBe(false); // derived but no audio anchor → meaningless
    m = observeMarks(m, obs({ now: 200, audioReady: true, allDerived: true }));
    expect(shouldEmit(m, false)).toBe(true); // both known → emit
  });

  it("emits on exhaustion once audio is known, even though alignment never derived", () => {
    let m = emptyMarks(0);
    m = observeMarks(m, obs({ now: 300, audioReady: true }));
    expect(shouldEmit(m, false)).toBe(false);
    expect(shouldEmit(m, true)).toBe(true); // exhausted + have the audio anchor
  });

  it("lag_ms = all-derived MINUS audio-ready; the headline 'markers lag audio' figure", () => {
    let m = emptyMarks(1000);
    m = observeMarks(m, obs({ now: 1200, audioReady: true }));
    m = observeMarks(m, obs({ now: 1500, audioReady: true, hasPartial: true }));
    m = observeMarks(m, obs({ now: 6200, audioReady: true, hasPartial: true, allDerived: true }));
    const ev = lagEvent(7, m, false);
    // Emitted at all-derived before the canonical → outcome "derived", ms_final null.
    expect(ev).toMatchObject({ seg: 7, cache: "cold", outcome: "derived", ms_audio: 200, ms_first_partial: 500, ms_all_derived: 5200, ms_final: null });
    expect(ev.lag_ms).toBe(5000); // 5200 (all-derived) − 200 (audio) = 5s behind audio
  });

  it("cache hit: audio + markers ~instant → lag ≈ 0, outcome final", () => {
    let m = emptyMarks(0);
    m = observeMarks(m, obs({ now: 10, audioReady: true, cached: true, hasPartial: true, allDerived: true, isFinal: true }));
    const ev = lagEvent(0, m, false);
    expect(ev.cache).toBe("hit");
    expect(ev.outcome).toBe("final");
    expect(ev.lag_ms).toBe(0);
    expect(ev.ms_final).toBe(10);
  });

  it("markers ready BEFORE audio (cached alignment, audio still loading) → negative lag", () => {
    let m = emptyMarks(0);
    m = observeMarks(m, obs({ now: 0, hasPartial: true, allDerived: true, isFinal: true }));
    m = observeMarks(m, obs({ now: 1687, audioReady: true, hasPartial: true, allDerived: true, isFinal: true }));
    const ev = lagEvent(5, m, false);
    expect(ev.ms_all_derived).toBe(0);
    expect(ev.ms_audio).toBe(1687);
    expect(ev.lag_ms).toBe(-1687); // markers 1.7s ahead of audio
  });

  it("exhausted (no alignment): lag_ms null, outcome exhausted", () => {
    let m = emptyMarks(0);
    m = observeMarks(m, obs({ now: 400, audioReady: true }));
    const ev = lagEvent(3, m, true);
    expect(ev.outcome).toBe("exhausted");
    expect(ev.ms_all_derived).toBeNull();
    expect(ev.lag_ms).toBeNull();
    expect(ev.ms_audio).toBe(400);
  });
});
