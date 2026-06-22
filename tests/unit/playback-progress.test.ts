import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  loadLastSentence,
  saveLastSentence,
  clearLastSentence,
  hasResumePoint,
  listenMode,
} from "@/lib/playback-progress";

// A minimal in-memory Storage so the per-snippet resume mark can be tested under
// the node Vitest environment (no jsdom). The wrapper reads the `localStorage`
// global (mirroring notification-storage), so installing one exercises the real
// persistence path.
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
  return map;
}

beforeEach(() => {
  installFakeLocalStorage();
});

describe("playback-progress persistence", () => {
  it("returns null when nothing has been saved", () => {
    expect(loadLastSentence("snip-1")).toBeNull();
  });

  it("round-trips a saved mark", () => {
    saveLastSentence("snip-1", { seg: 3, sentence: 2 });
    expect(loadLastSentence("snip-1")).toEqual({ seg: 3, sentence: 2 });
  });

  it("scopes marks per snippet id", () => {
    saveLastSentence("snip-1", { seg: 1, sentence: 1 });
    saveLastSentence("snip-2", { seg: 5, sentence: 0 });
    expect(loadLastSentence("snip-1")).toEqual({ seg: 1, sentence: 1 });
    expect(loadLastSentence("snip-2")).toEqual({ seg: 5, sentence: 0 });
  });

  it("clears a saved mark", () => {
    saveLastSentence("snip-1", { seg: 2, sentence: 4 });
    clearLastSentence("snip-1");
    expect(loadLastSentence("snip-1")).toBeNull();
  });

  it("tolerates malformed stored JSON", () => {
    localStorage.setItem("playback:last:snip-1", "{not json");
    expect(loadLastSentence("snip-1")).toBeNull();
  });

  it("rejects non-finite / negative values on load", () => {
    localStorage.setItem("playback:last:a", JSON.stringify({ seg: -1, sentence: 0 }));
    localStorage.setItem("playback:last:b", JSON.stringify({ seg: 0, sentence: "x" }));
    localStorage.setItem("playback:last:c", JSON.stringify({ nope: true }));
    expect(loadLastSentence("a")).toBeNull();
    expect(loadLastSentence("b")).toBeNull();
    expect(loadLastSentence("c")).toBeNull();
  });

  it("does not persist invalid marks", () => {
    saveLastSentence("snip-1", { seg: -1, sentence: 2 });
    saveLastSentence("snip-1", { seg: NaN, sentence: 0 });
    expect(loadLastSentence("snip-1")).toBeNull();
  });

  it("ignores an empty id", () => {
    saveLastSentence("", { seg: 1, sentence: 1 });
    expect(loadLastSentence("")).toBeNull();
  });
});

describe("playback-progress storage-unavailable safety", () => {
  let saved: PropertyDescriptor | undefined;
  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    // Simulate a sandboxed/blocked context where touching localStorage throws.
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
  });
  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, "localStorage", saved);
  });

  it("degrades to null / no-op without throwing", () => {
    expect(() => saveLastSentence("snip-1", { seg: 1, sentence: 1 })).not.toThrow();
    expect(loadLastSentence("snip-1")).toBeNull();
    expect(() => clearLastSentence("snip-1")).not.toThrow();
  });
});

describe("resume-point derivation", () => {
  it("hasResumePoint is false for null and the very start (0,0)", () => {
    expect(hasResumePoint(null)).toBe(false);
    expect(hasResumePoint({ seg: 0, sentence: 0 })).toBe(false);
  });

  it("hasResumePoint is true once past the first sentence", () => {
    expect(hasResumePoint({ seg: 0, sentence: 1 })).toBe(true);
    expect(hasResumePoint({ seg: 2, sentence: 0 })).toBe(true);
  });

  it("listenMode reflects whether there is a meaningful resume point", () => {
    expect(listenMode(null)).toBe("listen");
    expect(listenMode({ seg: 0, sentence: 0 })).toBe("listen");
    expect(listenMode({ seg: 1, sentence: 3 })).toBe("continue");
  });
});
