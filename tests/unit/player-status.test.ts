import { describe, it, expect } from "vitest";
import { currentPosition, formatPlayerStatus } from "@/lib/player-status";
import type { QueueTrack } from "@/lib/snippet-audio";

function paraQueue(title: string, n: number): QueueTrack[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `s#${i}`,
    title,
    url: `/tts?seg=${i}`,
    groupId: "s",
    segmentIndex: i,
  }));
}

describe("currentPosition", () => {
  it("reports 1-based paragraph position + total from a paragraph queue", () => {
    const q = paraQueue("No, Artificial Intelligence Is Not Conscious", 19);
    expect(currentPosition(q, 9)).toEqual({
      title: "No, Artificial Intelligence Is Not Conscious",
      current: 10,
      total: 19,
    });
  });

  it("counts only tracks in the current snippet's group", () => {
    const q: QueueTrack[] = [
      ...paraQueue("A", 3),
      { id: "b#0", title: "B", url: "/b", groupId: "b", segmentIndex: 0 },
    ];
    // index 1 is paragraph 2 of group "A" (total 3), not 2 of 4
    expect(currentPosition(q, 1)).toEqual({ title: "A", current: 2, total: 3 });
  });

  it("falls back to index/length for a non-paragraph queue", () => {
    const q: QueueTrack[] = [
      { id: "1", title: "One", url: "/1" },
      { id: "2", title: "Two", url: "/2" },
    ];
    expect(currentPosition(q, 1)).toEqual({ title: "Two", current: 2, total: 2 });
  });

  it("returns null for an out-of-range index", () => {
    expect(currentPosition([], 0)).toBeNull();
  });
});

describe("formatPlayerStatus", () => {
  it("formats title - current/total", () => {
    expect(
      formatPlayerStatus({
        title: "No, Artificial Intelligence Is Not Conscious",
        current: 10,
        total: 19,
      })
    ).toBe("No, Artificial Intelligence Is Not Conscious - 10/19");
  });

  it("puts the ellipsis before the dash when the title is too long", () => {
    const out = formatPlayerStatus(
      { title: "A".repeat(80), current: 2, total: 5 },
      20
    );
    expect(out).toBe(`${"A".repeat(20)}… - 2/5`);
    // the counter is never truncated
    expect(out.endsWith(" - 2/5")).toBe(true);
  });
});
