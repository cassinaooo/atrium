import { describe, it, expect, beforeEach } from "vitest";
import {
  OFFLINE_CACHE_NAME,
  classifyReaderUrl,
  urlBelongsToSnippet,
  openOfflineCache,
  clearSnippetFromCache,
} from "@/lib/offline-cache";

// ---- Minimal in-memory CacheStorage/Cache fakes (the browser globals don't
// exist under Vitest/node). They model only what offline-cache.ts uses. ----
class FakeCache {
  store = new Map<string, Response>();
  async match(req: Request | string): Promise<Response | undefined> {
    return this.store.get(typeof req === "string" ? req : req.url);
  }
  async put(req: Request | string, res: Response): Promise<void> {
    this.store.set(typeof req === "string" ? req : req.url, res);
  }
  async delete(req: Request | string): Promise<boolean> {
    return this.store.delete(typeof req === "string" ? req : req.url);
  }
  async keys(): Promise<Request[]> {
    return [...this.store.keys()].map((u) => new Request(u));
  }
}
class FakeCacheStorage {
  caches = new Map<string, FakeCache>();
  async open(name: string): Promise<FakeCache> {
    let c = this.caches.get(name);
    if (!c) this.caches.set(name, (c = new FakeCache()));
    return c;
  }
}

describe("classifyReaderUrl", () => {
  it("classifies the per-paragraph audio URL", () => {
    expect(classifyReaderUrl("https://x.test/api/snippets/abc/tts?v=z9&seg=2")).toEqual({
      kind: "audio",
      id: "abc",
    });
  });
  it("classifies the alignment poll URL", () => {
    expect(classifyReaderUrl("/api/snippets/abc/align?seg=4")).toEqual({ kind: "align", id: "abc" });
  });
  it("classifies the snippet payload URL", () => {
    expect(classifyReaderUrl("/api/snippets/abc")).toEqual({ kind: "snippet", id: "abc" });
  });
  it("does NOT classify the live marker stream (intentionally never cached)", () => {
    expect(classifyReaderUrl("/api/snippets/abc/clip/markers?seg=0")).toBeNull();
  });
  it("does NOT classify refine / reorder / the list", () => {
    expect(classifyReaderUrl("/api/snippets/abc/refine")).toBeNull();
    expect(classifyReaderUrl("/api/snippets/abc/reorder")).toBeNull();
    expect(classifyReaderUrl("/api/snippets")).toBeNull();
  });
  it("ignores unrelated routes", () => {
    expect(classifyReaderUrl("/api/version")).toBeNull();
    expect(classifyReaderUrl("/snippets/abc")).toBeNull();
  });
});

describe("urlBelongsToSnippet", () => {
  it("is true for the snippet's own data URLs only", () => {
    expect(urlBelongsToSnippet("/api/snippets/abc/tts?seg=1", "abc")).toBe(true);
    expect(urlBelongsToSnippet("/api/snippets/abc/align?seg=1", "abc")).toBe(true);
    expect(urlBelongsToSnippet("/api/snippets/abc", "abc")).toBe(true);
    expect(urlBelongsToSnippet("/api/snippets/other/tts?seg=1", "abc")).toBe(false);
  });
});

describe("openOfflineCache / clearSnippetFromCache", () => {
  let cs: FakeCacheStorage;
  beforeEach(() => {
    cs = new FakeCacheStorage();
  });

  it("returns null when there is no CacheStorage (SSR / unsupported)", async () => {
    expect(await openOfflineCache(null)).toBeNull();
  });

  it("opens the single named cache", async () => {
    const cache = await openOfflineCache(cs as unknown as CacheStorage);
    expect(cache).not.toBeNull();
    expect(cs.caches.has(OFFLINE_CACHE_NAME)).toBe(true);
  });

  it("clears only the target snippet's entries, leaving others intact", async () => {
    const cache = (await openOfflineCache(cs as unknown as CacheStorage))!;
    await cache.put("https://x.test/api/snippets/abc/tts?seg=0", new Response("a0"));
    await cache.put("https://x.test/api/snippets/abc/align?seg=0", new Response("al"));
    await cache.put("https://x.test/api/snippets/keep/tts?seg=0", new Response("k0"));

    await clearSnippetFromCache("abc", cs as unknown as CacheStorage);

    expect(await cache.match("https://x.test/api/snippets/abc/tts?seg=0")).toBeUndefined();
    expect(await cache.match("https://x.test/api/snippets/abc/align?seg=0")).toBeUndefined();
    expect(await cache.match("https://x.test/api/snippets/keep/tts?seg=0")).toBeDefined();
  });
});
