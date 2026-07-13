import { describe, it, expect, beforeEach } from "vitest";
import { getSrGapsEnabled, setSrGapsEnabled } from "@/lib/sr-gaps-flag";

// A minimal in-memory Storage so the on-device flag can be tested under the node
// Vitest environment (no jsdom). The wrapper reads the `localStorage` global, so
// installing one here exercises the real persistence path (mirrors
// links-flag.test.ts / notification-storage.test.ts).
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

describe("screen-reader-gaps feature flag persistence", () => {
  it("defaults to OFF when nothing is stored", () => {
    // The inter-paragraph silence is opt-in for accessibility users, so it must
    // be OFF by default.
    expect(getSrGapsEnabled()).toBe(false);
  });

  it("round-trips an enabled flag", () => {
    setSrGapsEnabled(true);
    expect(getSrGapsEnabled()).toBe(true);
  });

  it("round-trips back to disabled", () => {
    setSrGapsEnabled(true);
    setSrGapsEnabled(false);
    expect(getSrGapsEnabled()).toBe(false);
  });

  it("tolerates a garbage stored value by treating it as OFF", () => {
    localStorage.setItem("sr-gaps.enabled", "not-a-bool");
    expect(getSrGapsEnabled()).toBe(false);
  });
});

describe("no-localStorage safety", () => {
  it("returns the OFF default and never throws when localStorage is unavailable", () => {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    expect(() => setSrGapsEnabled(true)).not.toThrow();
    expect(getSrGapsEnabled()).toBe(false);
  });
});
