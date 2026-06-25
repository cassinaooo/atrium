import { describe, it, expect, beforeEach } from "vitest";
import {
  loadDownload,
  saveDownload,
  clearDownload,
  isDownloaded,
  downloadedIds,
} from "@/lib/offline-state";

// Minimal in-memory Storage for the node Vitest environment (no jsdom), mirroring
// playback-progress.test.ts — exercises the real persistence path.
function installFakeLocalStorage() {
  const map = new Map<string, string>();
  const fake: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, String(v)),
  };
  (globalThis as unknown as { localStorage: Storage }).localStorage = fake;
}

describe("offline-state", () => {
  beforeEach(() => installFakeLocalStorage());

  it("returns null when nothing is recorded", () => {
    expect(loadDownload("abc")).toBeNull();
    expect(isDownloaded("abc", "v1")).toBe(false);
  });

  it("round-trips a completed download keyed by audioVersion", () => {
    saveDownload("abc", "v1", true);
    expect(loadDownload("abc")).toEqual({ audioVersion: "v1", completed: true });
    expect(isDownloaded("abc", "v1")).toBe(true);
  });

  it("is NOT considered downloaded when the content version moved on (stale)", () => {
    saveDownload("abc", "v1", true);
    expect(isDownloaded("abc", "v2")).toBe(false); // an edit/refine bumped the version
  });

  it("is NOT downloaded while a download is still in progress (completed=false)", () => {
    saveDownload("abc", "v1", false);
    expect(isDownloaded("abc", "v1")).toBe(false);
    expect(loadDownload("abc")).toEqual({ audioVersion: "v1", completed: false });
  });

  it("clears a record", () => {
    saveDownload("abc", "v1", true);
    clearDownload("abc");
    expect(loadDownload("abc")).toBeNull();
    expect(isDownloaded("abc", "v1")).toBe(false);
  });

  it("ignores malformed stored JSON", () => {
    localStorage.setItem("offline:download:abc", "{not json");
    expect(loadDownload("abc")).toBeNull();
  });

  it("downloadedIds lists only COMPLETED records (the SW manifest)", () => {
    saveDownload("done-1", "v1", true);
    saveDownload("done-2", "v1", true);
    saveDownload("in-flight", "v1", false); // not yet complete
    localStorage.setItem("unrelated:key", "x");
    expect(downloadedIds().sort()).toEqual(["done-1", "done-2"]);
  });
});
