import { describe, it, expect } from "vitest";
import { refiningSentenceKeys } from "@/lib/refining";

// A sentence is "refining" when the client has REQUESTED render+alignment for it
// and is still waiting on EITHER — i.e. requested ∧ ¬(rendered ∧ resolved). It stops
// pulsing once it is fully rendered AND its start is RESOLVED (trust ≥ derived — a real
// partial/derived start, not the char estimate). This is a pure function of the
// sentence's own refinement state — NOT its scroll/screen position — so it drives a
// per-span breathing class independent of the highlight.
describe("refiningSentenceKeys", () => {
  const counts = [3, 2, 4]; // 3 segments with 3/2/4 sentences

  it("a requested segment with NO alignment yet ⇒ all its sentences refine (the fetching case)", () => {
    const keys = refiningSentenceKeys({
      requested: [1],
      rendered: true,
      counts,
      isResolved: () => false,
    });
    expect(keys).toEqual(new Set(["1:0", "1:1"]));
  });

  it("a fully-aligned requested segment ⇒ none refine (stabilized)", () => {
    const keys = refiningSentenceKeys({
      requested: [0],
      rendered: true,
      counts,
      isResolved: () => true,
    });
    expect(keys.size).toBe(0);
  });

  it("partial alignment ⇒ only the not-yet-certain sentences refine", () => {
    const keys = refiningSentenceKeys({
      requested: [2],
      rendered: true,
      counts,
      isResolved: (_seg, i) => i < 2, // sentences 0,1 certain; 2,3 still pending
    });
    expect(keys).toEqual(new Set(["2:2", "2:3"]));
  });

  it("not-yet-rendered ⇒ every requested sentence refines even if 'aligned'", () => {
    const keys = refiningSentenceKeys({
      requested: [0],
      rendered: false, // spans not in the DOM yet (pending render)
      counts,
      isResolved: () => true,
    });
    expect(keys).toEqual(new Set(["0:0", "0:1", "0:2"]));
  });

  it("is position-independent: NON-requested segments never refine", () => {
    // Only segment 1 is requested; 0 and 2 must not appear regardless of alignment.
    const keys = refiningSentenceKeys({
      requested: [1],
      rendered: true,
      counts,
      isResolved: () => false,
    });
    for (const k of keys) expect(k.startsWith("1:")).toBe(true);
  });

  it("multiple requested segments are all considered", () => {
    const keys = refiningSentenceKeys({
      requested: [0, 2],
      rendered: true,
      counts,
      isResolved: (seg) => seg === 0, // seg 0 aligned, seg 2 not
    });
    expect(keys).toEqual(new Set(["2:0", "2:1", "2:2", "2:3"]));
  });

  it("ignores out-of-range / negative requested segments", () => {
    const keys = refiningSentenceKeys({
      requested: [-1, 5],
      rendered: true,
      counts,
      isResolved: () => false,
    });
    expect(keys.size).toBe(0);
  });
});
