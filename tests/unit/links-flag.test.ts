import { describe, it, expect, beforeEach } from "vitest";
import { getLinksEnabled, setLinksEnabled } from "@/lib/links-flag";

// A minimal in-memory Storage so the on-device flag can be tested under the node
// Vitest environment (no jsdom). The wrapper reads the `localStorage` global, so
// installing one here exercises the real persistence path (mirrors
// notification-storage.test.ts).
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

describe("links feature flag persistence", () => {
  it("defaults to OFF when nothing is stored", () => {
    // The feature is not ready for prime time, so it must be hidden by default.
    expect(getLinksEnabled()).toBe(false);
  });

  it("round-trips an enabled flag", () => {
    setLinksEnabled(true);
    expect(getLinksEnabled()).toBe(true);
  });

  it("round-trips back to disabled", () => {
    setLinksEnabled(true);
    setLinksEnabled(false);
    expect(getLinksEnabled()).toBe(false);
  });

  it("tolerates a garbage stored value by treating it as OFF", () => {
    localStorage.setItem("links.enabled", "not-a-bool");
    expect(getLinksEnabled()).toBe(false);
  });
});

describe("no-localStorage safety", () => {
  it("returns the OFF default and never throws when localStorage is unavailable", () => {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    expect(() => setLinksEnabled(true)).not.toThrow();
    expect(getLinksEnabled()).toBe(false);
  });
});
