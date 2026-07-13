import { describe, it, expect, beforeEach } from "vitest";
import {
  getPlaybackSpeed,
  setPlaybackSpeed,
  nextSpeed,
  PLAYBACK_SPEEDS,
  DEFAULT_PLAYBACK_SPEED,
} from "@/lib/playback-speed";

// A minimal in-memory Storage so the on-device preference can be tested under the
// node Vitest environment (no jsdom). The wrapper reads the `localStorage` global,
// so installing one here exercises the real persistence path (mirrors
// links-flag.test.ts).
function installFakeLocalStorage() {
  const map = new Map<string, string>();
  const fake: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  };
  (globalThis as unknown as { localStorage: Storage }).localStorage = fake;
}

beforeEach(() => {
  installFakeLocalStorage();
});

describe("playback speed cycle (nextSpeed)", () => {
  it("cycles 1 → 1.25 → 1.5 → 2 → 3 in order", () => {
    expect(nextSpeed(1)).toBe(1.25);
    expect(nextSpeed(1.25)).toBe(1.5);
    expect(nextSpeed(1.5)).toBe(2);
    expect(nextSpeed(2)).toBe(3);
  });

  it("wraps from the last speed (3) back to the first (1)", () => {
    expect(nextSpeed(3)).toBe(1);
  });

  it("stepping through the whole cycle returns to the start", () => {
    let s: number = PLAYBACK_SPEEDS[0];
    for (let i = 0; i < PLAYBACK_SPEEDS.length; i++) s = nextSpeed(s);
    expect(s).toBe(PLAYBACK_SPEEDS[0]);
  });

  it("restarts the cycle from a value no longer in the set", () => {
    expect(nextSpeed(0.75)).toBe(PLAYBACK_SPEEDS[0]);
    expect(nextSpeed(2.5)).toBe(PLAYBACK_SPEEDS[0]);
  });

  it("exposes exactly the required cycle", () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([1, 1.25, 1.5, 2, 3]);
  });
});

describe("playback speed persistence", () => {
  it("defaults to 1× when nothing is stored", () => {
    expect(getPlaybackSpeed()).toBe(DEFAULT_PLAYBACK_SPEED);
    expect(getPlaybackSpeed()).toBe(1);
  });

  it("round-trips each allowed speed", () => {
    for (const s of PLAYBACK_SPEEDS) {
      setPlaybackSpeed(s);
      expect(getPlaybackSpeed()).toBe(s);
    }
  });

  it("ignores an attempt to persist a speed outside the cycle", () => {
    setPlaybackSpeed(1.5);
    setPlaybackSpeed(4); // not in the set — must be rejected, keeping the last valid
    expect(getPlaybackSpeed()).toBe(1.5);
  });

  it("tolerates a garbage stored value by treating it as 1×", () => {
    localStorage.setItem("playback:speed", "not-a-number");
    expect(getPlaybackSpeed()).toBe(1);
  });

  it("tolerates a stored value outside the set by treating it as 1×", () => {
    localStorage.setItem("playback:speed", "0.5");
    expect(getPlaybackSpeed()).toBe(1);
  });
});

describe("no-localStorage safety", () => {
  it("returns the default and never throws when localStorage is unavailable", () => {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    expect(() => setPlaybackSpeed(2)).not.toThrow();
    expect(getPlaybackSpeed()).toBe(1);
  });
});
