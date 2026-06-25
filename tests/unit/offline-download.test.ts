import { describe, it, expect } from "vitest";
import { planDownload, runDownload, type DownloadDeps } from "@/lib/offline-download";
import type { ReaderSnippet } from "@/lib/reader-props";

// A minimal snippet with three paragraphs. readingMarkdown picks
// refined_markdown ?? body_markdown; planReading splits on blank lines.
function snippet(over: Partial<ReaderSnippet> = {}): ReaderSnippet {
  return {
    id: "abc",
    title: "Test",
    body_markdown: "Para one is here.\n\nPara two is here.\n\nPara three is here.",
    refined_markdown: null,
    speech_text: null,
    ...(over as object),
  } as unknown as ReaderSnippet;
}

// A fake offline cache + a fetch spy. `responses` maps a URL (or a predicate via
// the queue) to the Response sequence returned on each call.
function harness(opts: {
  audioStatus?: number;
  alignStatusSeq?: number[]; // status returned per attempt for ANY align URL
  snippetStatus?: number;
} = {}) {
  const cache = new Map<string, Response>();
  const calls: string[] = [];
  const alignAttempts = new Map<string, number>();
  const fetchImpl = async (url: string): Promise<Response> => {
    calls.push(url);
    if (url.includes("/align")) {
      const n = alignAttempts.get(url) ?? 0;
      alignAttempts.set(url, n + 1);
      const seq = opts.alignStatusSeq ?? [200];
      const status = seq[Math.min(n, seq.length - 1)];
      return new Response(status === 200 ? '{"sentences":[]}' : null, { status });
    }
    if (url.includes("/tts")) return new Response("audiobytes", { status: opts.audioStatus ?? 200 });
    return new Response('{"snippet":{}}', { status: opts.snippetStatus ?? 200 });
  };
  const deps = (over: Partial<DownloadDeps> = {}): DownloadDeps => ({
    alignmentEnabled: false,
    fetch: fetchImpl,
    cacheHas: async (url) => cache.has(url),
    cachePut: async (url, res) => {
      cache.set(url, res);
    },
    sleep: async () => {},
    alignBatchSize: 6,
    alignAttempts: 5,
    alignDelayMs: 1,
    ...over,
  });
  return { cache, calls, alignAttempts, deps };
}

describe("planDownload", () => {
  it("plans one audio item per paragraph + the snippet payload (alignment off)", () => {
    const items = planDownload(snippet(), { alignmentEnabled: false });
    const audio = items.filter((i) => i.kind === "audio");
    expect(audio).toHaveLength(3);
    expect(audio[0].url).toMatch(/\/api\/snippets\/abc\/tts\?v=.+&seg=0/);
    expect(audio[2].url).toMatch(/seg=2/);
    expect(items.filter((i) => i.kind === "align")).toHaveLength(0);
    expect(items.filter((i) => i.kind === "snippet")).toEqual([
      { kind: "snippet", url: "/api/snippets/abc" },
    ]);
  });

  it("adds one alignment item per paragraph when alignment is enabled", () => {
    const items = planDownload(snippet(), { alignmentEnabled: true });
    const align = items.filter((i) => i.kind === "align");
    expect(align).toHaveLength(3);
    expect(align[0].url).toBe("/api/snippets/abc/align?seg=0");
    expect(items).toHaveLength(3 + 3 + 1);
  });
});

describe("runDownload", () => {
  it("warms every item into the cache and reports progress to completion", async () => {
    const h = harness();
    const progress: Array<[number, number]> = [];
    const res = await runDownload(snippet(), h.deps({
      alignmentEnabled: false,
      onProgress: (d, t) => progress.push([d, t]),
    }));
    expect(res.ok).toBe(true);
    expect(res.audioComplete).toBe(true);
    expect(res.done).toBe(res.total);
    expect(res.total).toBe(4); // 3 audio + payload
    // every planned URL ended up cached
    expect([...h.cache.keys()].filter((u) => u.includes("/tts"))).toHaveLength(3);
    expect(h.cache.has("/api/snippets/abc")).toBe(true);
    // progress climbs and ends at total/total
    expect(progress.at(-1)).toEqual([4, 4]);
  });

  it("RESUMES: skips already-cached items, fetching only the rest", async () => {
    const h = harness();
    // Pre-seed two audio clips (a prior interrupted download).
    const planned = planDownload(snippet(), { alignmentEnabled: false });
    h.cache.set(planned[0].url, new Response("x"));
    h.cache.set(planned[1].url, new Response("x"));

    const res = await runDownload(snippet(), h.deps({ alignmentEnabled: false }));
    expect(res.done).toBe(res.total); // still reaches completion
    // the two pre-seeded audio URLs were NOT re-fetched
    expect(h.calls).not.toContain(planned[0].url);
    expect(h.calls).not.toContain(planned[1].url);
    expect(h.calls).toContain(planned[2].url);
  });

  it("POLLS alignment to a settled 200 (204 → retry), then caches it", async () => {
    const h = harness({ alignStatusSeq: [204, 204, 200] });
    const res = await runDownload(snippet(), h.deps({ alignmentEnabled: true }));
    expect(res.alignComplete).toBe(true);
    // each align URL was polled until 200 (3 attempts)
    expect(h.alignAttempts.get("/api/snippets/abc/align?seg=0")).toBe(3);
    expect(h.cache.has("/api/snippets/abc/align?seg=0")).toBe(true);
  });

  it("treats alignment as BEST-EFFORT: audio completes even if align never settles", async () => {
    const h = harness({ alignStatusSeq: [204] }); // never ready within the attempt cap
    const res = await runDownload(snippet(), h.deps({ alignmentEnabled: true, alignAttempts: 3 }));
    expect(res.audioComplete).toBe(true);
    expect(res.ok).toBe(true); // audio + payload done ⇒ "available offline"
    expect(res.alignComplete).toBe(false);
    expect(h.cache.has("/api/snippets/abc/align?seg=0")).toBe(false);
  });

  it("makes NO alignment requests when alignment is disabled", async () => {
    const h = harness();
    await runDownload(snippet(), h.deps({ alignmentEnabled: false }));
    expect(h.calls.some((u) => u.includes("/align"))).toBe(false);
  });

  it("stops early when aborted and reports a partial, non-ok result", async () => {
    const h = harness();
    const ctrl = new AbortController();
    ctrl.abort();
    const res = await runDownload(snippet(), h.deps({ alignmentEnabled: false, signal: ctrl.signal }));
    expect(res.aborted).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.done).toBeLessThan(res.total);
  });
});
