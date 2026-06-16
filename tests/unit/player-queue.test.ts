import { describe, it, expect } from "vitest";
import {
  playerReducer,
  initialPlayerState,
  canNext,
  canPrev,
  type PlayerState,
} from "@/lib/player-queue";
import type { QueueTrack } from "@/lib/snippet-audio";

const tracks: QueueTrack[] = [
  { id: "a", title: "A", url: "/api/snippets/a/tts?v=1" },
  { id: "b", title: "B", url: "/api/snippets/b/tts?v=2" },
  { id: "c", title: "C", url: "/api/snippets/c/tts?v=3" },
];

const queued = (index = 0): PlayerState =>
  playerReducer(initialPlayerState, { type: "SET_QUEUE", tracks, startIndex: index });

describe("playerReducer", () => {
  it("SET_QUEUE seeds the queue, starts playing, clamps startIndex", () => {
    const s = playerReducer(initialPlayerState, { type: "SET_QUEUE", tracks, startIndex: 99 });
    expect(s.tracks).toHaveLength(3);
    expect(s.currentIndex).toBe(2); // clamped to last
    expect(s.isPlaying).toBe(true);
    expect(s.status).toBe("loading");
  });

  it("SET_QUEUE with an empty list resets to idle", () => {
    expect(playerReducer(queued(), { type: "SET_QUEUE", tracks: [], startIndex: 0 })).toEqual(initialPlayerState);
  });

  it("NEXT advances and resets per-track fields; stops at the last track", () => {
    let s = queued(0);
    s = playerReducer(s, { type: "TIME", currentTime: 5, duration: 10 });
    s = playerReducer(s, { type: "NEXT" });
    expect(s.currentIndex).toBe(1);
    expect(s.currentTime).toBe(0);
    expect(s.isPlaying).toBe(true);
    const atLast = playerReducer(queued(2), { type: "NEXT" });
    expect(atLast.currentIndex).toBe(2); // no-op at the end
  });

  it("PREV goes back; no-op at the first track", () => {
    expect(playerReducer(queued(2), { type: "PREV" }).currentIndex).toBe(1);
    expect(playerReducer(queued(0), { type: "PREV" }).currentIndex).toBe(0);
  });

  it("ENDED auto-advances mid-queue and stops (not playing) at the end", () => {
    expect(playerReducer(queued(0), { type: "ENDED" }).currentIndex).toBe(1);
    const end = playerReducer(queued(2), { type: "ENDED" });
    expect(end.currentIndex).toBe(2);
    expect(end.isPlaying).toBe(false);
    expect(end.status).toBe("ready");
  });

  it("GO_TO jumps to a valid index, ignores out-of-range", () => {
    expect(playerReducer(queued(0), { type: "GO_TO", index: 2 }).currentIndex).toBe(2);
    expect(playerReducer(queued(0), { type: "GO_TO", index: 5 }).currentIndex).toBe(0);
    expect(playerReducer(queued(1), { type: "GO_TO", index: -1 }).currentIndex).toBe(1);
  });

  it("TIME updates clock and flips loading -> ready", () => {
    const s = playerReducer(queued(0), { type: "TIME", currentTime: 2, duration: 8 });
    expect(s.currentTime).toBe(2);
    expect(s.duration).toBe(8);
    expect(s.status).toBe("ready");
  });

  it("TIME keeps the last finite duration when a streaming reading is non-finite", () => {
    let s = playerReducer(queued(0), { type: "TIME", currentTime: 2, duration: 8 });
    // A streaming clip can momentarily report Infinity/NaN duration — that must
    // NOT wipe the known duration (which wedged the seeker + highlight).
    s = playerReducer(s, { type: "TIME", currentTime: 3, duration: Infinity });
    expect(s.duration).toBe(8);
    s = playerReducer(s, { type: "TIME", currentTime: 4, duration: NaN });
    expect(s.duration).toBe(8);
    expect(s.currentTime).toBe(4);
  });

  it("TIME clamps the playhead into [0, duration]", () => {
    let s = playerReducer(queued(0), { type: "TIME", currentTime: 5, duration: 8 });
    s = playerReducer(s, { type: "TIME", currentTime: 99, duration: 8 });
    expect(s.currentTime).toBe(8); // never past the end
    s = playerReducer(s, { type: "TIME", currentTime: -3, duration: 8 });
    expect(s.currentTime).toBe(0);
  });

  it("PLAY/PAUSE toggle isPlaying (PLAY is a no-op with no queue)", () => {
    expect(playerReducer(initialPlayerState, { type: "PLAY" }).isPlaying).toBe(false);
    expect(playerReducer(queued(0), { type: "PAUSE" }).isPlaying).toBe(false);
  });

  it("ERROR sets error status and pauses; CLEAR resets", () => {
    expect(playerReducer(queued(0), { type: "ERROR" })).toMatchObject({ status: "error", isPlaying: false });
    expect(playerReducer(queued(0), { type: "CLEAR" })).toEqual(initialPlayerState);
  });
});

describe("canNext / canPrev", () => {
  it("reflect position in the queue", () => {
    expect(canPrev(queued(0))).toBe(false);
    expect(canNext(queued(0))).toBe(true);
    expect(canPrev(queued(2))).toBe(true);
    expect(canNext(queued(2))).toBe(false);
  });
});
