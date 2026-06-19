// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { logSeek, seekInfo } from "@/lib/seek-debug";

type WithLog = Window & typeof globalThis & { __seekLog?: unknown[] };

describe("seekInfo (packed string for the Sentry log)", () => {
  it("packs the key values into ONE string (the MCP only reads string attrs)", () => {
    expect(
      seekInfo({ seg: 2, sentence: 6, frac: 0.618, target: 86.04, duration: 139.2, buffered: 140, elapsedMs: 1900, clip: "abc123" })
    ).toBe("seg=2 s=6 frac=0.618 target=86.0 dur=139 buf=140 elapsed=1900ms clip=abc123");
  });
  it("includes the start fraction even when the target seconds aren't known yet (deferred tap)", () => {
    expect(seekInfo({ seg: 3, sentence: 4, frac: 0.25, clip: "h" })).toBe("seg=3 s=4 frac=0.250 clip=h");
  });
  it("omits absent fields", () => {
    expect(seekInfo({ seg: 0, sentence: 0 })).toBe("seg=0 s=0");
    expect(seekInfo({ seg: 1, sentence: 3, clip: "h" })).toBe("seg=1 s=3 clip=h");
  });
  it("never leaks the sentence text (no `text` field on the input or output)", () => {
    // seekInfo's input type has no `text` — this documents the rule: text stays local.
    expect(seekInfo({ seg: 1, sentence: 1, target: 5 })).not.toContain("the old lighthouse");
  });
});

describe("logSeek (window.__seekLog ring buffer)", () => {
  beforeEach(() => {
    delete (window as unknown as WithLog).__seekLog;
  });

  it("appends records (with the sentence TEXT — local only)", () => {
    logSeek({ kind: "immediate", seg: 0, sentence: 2, clip: "h", text: "A sentence.", target: 12.3 });
    const log = (window as unknown as WithLog).__seekLog!;
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: "immediate", seg: 0, sentence: 2, text: "A sentence.", target: 12.3 });
  });

  it("caps the ring buffer at 100 (keeps the most recent)", () => {
    for (let i = 0; i < 150; i++) logSeek({ kind: "tap", seg: 0, sentence: i });
    const log = (window as unknown as WithLog).__seekLog! as { sentence: number }[];
    expect(log).toHaveLength(100);
    expect(log[0].sentence).toBe(50); // oldest 50 dropped
    expect(log[99].sentence).toBe(149);
  });
});
