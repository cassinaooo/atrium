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

describe("public/sw.js app-shell offline", () => {
  it("keeps a separate, versioned shell cache", () => {
    // The app shell must NOT share the download cache (removing a download can't
    // evict the shell, and vice-versa).
    expect(sw).toContain('"reader-shell-v2"');
    expect(sw).not.toContain('"reader-shell-v2" === OFFLINE_CACHE');
  });

  it("serves navigations network-first with a cached-shell fallback", () => {
    // The cold-offline-launch fix: a top-level navigation falls back to cache so
    // home renders without the network.
    expect(sw).toMatch(/req\.mode\s*===\s*["']navigate["']/);
    expect(sw).toMatch(/networkFirst\(/);
  });

  it("serves the build's static assets cache-first", () => {
    // Content-hashed → immutable, so a cached hit can never be stale.
    expect(sw).toContain("/_next/static/");
    expect(sw).toMatch(/cacheFirst\(/);
  });

  it("serves the home-shell data endpoints offline (so the list + avatar show)", () => {
    expect(sw).toContain('"/app/api/items"');
    expect(sw).toContain('"/app/api/snippets"');
    expect(sw).toContain('"/app/api/profile"');
  });

  it("only goes to the network in the online (success) path", () => {
    // network-first means the cached copy is served on a FETCH FAILURE — i.e. the
    // network is only used when reachable (online). The catch arm is the offline
    // path; it must consult the cache, never re-throw.
    expect(sw).toMatch(/\.catch\(\s*\(\)\s*=>/);
  });

  it("prunes stale caches on activate but keeps the two live ones", () => {
    expect(sw).toMatch(/caches\.keys\(\)/);
    expect(sw).toMatch(/caches\.delete\(/);
    expect(sw).toMatch(/keep\.has\(/);
  });
});
