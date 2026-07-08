import { describe, it, expect, beforeEach } from "vitest";
import {
  getInboxSeen,
  markInboxSeen,
  getSharedSeen,
  markSharedSeen,
  getPrefs,
  setPrefs,
} from "@/lib/notification-storage";

// A minimal in-memory Storage so the once-per-client flags can be tested under
// the node Vitest environment (no jsdom). The wrapper reads the `localStorage`
// global, so installing one here exercises the real persistence path.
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

describe("once-per-client explainer flags", () => {
  it("inbox-seen starts false and persists once marked", () => {
    expect(getInboxSeen()).toBe(false);
    markInboxSeen();
    expect(getInboxSeen()).toBe(true);
  });

  it("shared-seen starts false and persists once marked", () => {
    expect(getSharedSeen()).toBe(false);
    markSharedSeen();
    expect(getSharedSeen()).toBe(true);
  });

  it("the two flags are independent", () => {
    markInboxSeen();
    expect(getSharedSeen()).toBe(false);
  });
});

describe("prefs persistence", () => {
  it("defaults to all-on when nothing is stored", () => {
    expect(getPrefs()).toEqual({ shared: true });
  });

  it("round-trips a saved preference", () => {
    setPrefs({ shared: false });
    expect(getPrefs().shared).toBe(false);
  });

  it("fills in defaults for keys absent from storage", () => {
    setPrefs({} as Record<string, boolean>);
    expect(getPrefs().shared).toBe(true);
  });
});

describe("no-localStorage safety", () => {
  it("returns sane defaults and never throws when localStorage is unavailable", () => {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    expect(() => markInboxSeen()).not.toThrow();
    expect(getInboxSeen()).toBe(false);
    expect(getPrefs()).toEqual({ shared: true });
  });
});
