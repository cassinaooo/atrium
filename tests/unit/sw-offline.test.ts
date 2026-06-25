import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { OFFLINE_CACHE_NAME, classifyReaderUrl } from "@/lib/offline-cache";

// public/sw.js is a hand-rolled plain script — it can't import the ES module, so
// it inlines an equivalent matcher + cache name. These guards fail the build if
// the two drift apart (the cache name MUST match, and the SW must add a fetch
// handler that serves the reader's data calls cache-first).
const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

describe("public/sw.js offline serving", () => {
  it("uses the same cache name as offline-cache.ts", () => {
    expect(sw).toContain(OFFLINE_CACHE_NAME);
  });

  it("intercepts fetch (the handler is no longer a no-op)", () => {
    expect(sw).toMatch(/addEventListener\(\s*["']fetch["']/);
    // the old no-op body was exactly `() => {}`
    expect(sw).not.toMatch(/addEventListener\(\s*["']fetch["']\s*,\s*\(\)\s*=>\s*\{\}\s*\)/);
  });

  it("matches the same cacheable reader paths the lib does", () => {
    // sanity-cross-check: the lib classifies these as cacheable, and the SW
    // references the tts/align path markers it keys on.
    expect(classifyReaderUrl("/api/snippets/x/tts?seg=0")).toEqual({ kind: "audio", id: "x" });
    expect(classifyReaderUrl("/api/snippets/x/align?seg=0")).toEqual({ kind: "align", id: "x" });
    // The SW keys on the same path segments + resource kinds.
    expect(sw).toMatch(/["']tts["']/);
    expect(sw).toMatch(/["']align["']/);
    expect(sw).toContain("snippets");
    expect(sw).toContain('"audio"');
  });

  it("never caches the live marker stream", () => {
    // The SW must explicitly exclude clip/markers (the lib returns null for it).
    expect(classifyReaderUrl("/api/snippets/x/clip/markers?seg=0")).toBeNull();
    expect(sw).toContain("markers");
  });

  it("only stores a successful (200) response", () => {
    expect(sw).toMatch(/status\s*===\s*200/);
  });

  it("only intervenes for DOWNLOADED snippets (manifest-gated, never hijacks normal playback)", () => {
    // The SW keeps an in-memory set fed by postMessage, and bails out for any
    // snippet not in it — so non-downloaded reads pass through to the network.
    expect(sw).toContain("offline:manifest");
    expect(sw).toMatch(/downloaded\.has\(/);
  });
});
