// Download orchestrator — "downloading" is the act of warming the offline cache
// (src/lib/offline-cache.ts) COMPLETELY, ahead of use, so a passage later reads
// with zero network.
//
// It warms exactly the URLs the reader requests at read time:
//   • audio  — one /tts clip per paragraph, the SAME URLs segmentTracks builds
//              (so the cache key matches what the player fetches)
//   • align  — one /align poll per paragraph, DRIVEN TO A SETTLED 200 in batches
//              (a miss returns 204 and enqueues server-side work, so this is
//              poll-to-settle, not a one-shot GET). Best-effort: offline, an
//              unsettled paragraph falls back to the client estimate. Only added
//              when forced alignment is on — estimate mode needs no network for
//              the highlight/scrubber.
//   • snippet — the full row, so a warm reopen reads text offline.
//
// All I/O is injected (fetch / cacheHas / cachePut / sleep) so the orchestration
// is unit-tested without a real Cache or network, and resumes from a partial
// download by skipping anything already cached.

import { withBase } from "./base-path";
import { readerPropsFromSnippet, type ReaderSnippet } from "./reader-props";
import { segmentTracks, voiceParam } from "./snippet-audio";

export interface DownloadItem {
  kind: "audio" | "align" | "snippet";
  url: string;
  seg?: number;
}

export interface DownloadDeps {
  alignmentEnabled: boolean;
  // The user's TTS voice — threaded onto the cached audio + align URLs (non-default
  // only) so an offline copy matches the voice the reader plays online.
  voice?: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  cacheHas: (url: string) => Promise<boolean>;
  cachePut: (url: string, res: Response) => Promise<void>;
  // How many alignment paragraphs to poll concurrently (the user's "batch of
  // 5–10"). Audio uses the same width.
  alignBatchSize?: number;
  // Per-paragraph alignment poll ceiling + delay between 204 retries.
  alignAttempts?: number;
  alignDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

export interface DownloadResult {
  ok: boolean; // audio + payload fully cached ⇒ "available offline"
  audioComplete: boolean;
  alignComplete: boolean;
  aborted: boolean;
  done: number;
  total: number;
}

const DEFAULT_BATCH = 6;
const DEFAULT_ALIGN_ATTEMPTS = 12;
const DEFAULT_ALIGN_DELAY_MS = 2500;

// Pure: the full work list for a passage, in warm order (audio, then alignment,
// then the payload).
export function planDownload(
  snippet: ReaderSnippet,
  opts: { alignmentEnabled: boolean; voice?: string },
): DownloadItem[] {
  const props = readerPropsFromSnippet(snippet);
  const tracks = segmentTracks(snippet.id, snippet.title, props.segments, opts.voice);
  const items: DownloadItem[] = [];
  tracks.forEach((t, seg) => items.push({ kind: "audio", url: t.url, seg }));
  if (opts.alignmentEnabled) {
    props.segments.forEach((_, seg) =>
      items.push({
        kind: "align",
        url: withBase(`/api/snippets/${snippet.id}/align?seg=${seg}`) + voiceParam(opts.voice),
        seg,
      }),
    );
  }
  items.push({ kind: "snippet", url: withBase(`/api/snippets/${snippet.id}`) });
  return items;
}

// Run each item through `fn` with bounded concurrency, stopping promptly on abort.
async function mapPool<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let idx = 0;
  const width = Math.max(1, Math.min(limit, items.length));
  const worker = async () => {
    while (idx < items.length) {
      if (signal?.aborted) return;
      const item = items[idx++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
}

export async function runDownload(snippet: ReaderSnippet, deps: DownloadDeps): Promise<DownloadResult> {
  const {
    alignmentEnabled,
    voice,
    fetch,
    cacheHas,
    cachePut,
    alignBatchSize = DEFAULT_BATCH,
    alignAttempts = DEFAULT_ALIGN_ATTEMPTS,
    alignDelayMs = DEFAULT_ALIGN_DELAY_MS,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    onProgress,
    signal,
  } = deps;

  const items = planDownload(snippet, { alignmentEnabled, voice });
  const total = items.length;
  let done = 0;
  const cached = { audio: 0, align: 0, snippet: 0 };
  const counts = {
    audio: items.filter((i) => i.kind === "audio").length,
    align: items.filter((i) => i.kind === "align").length,
    snippet: items.filter((i) => i.kind === "snippet").length,
  };

  const advance = (item: DownloadItem, stored: boolean) => {
    done += 1;
    if (stored) cached[item.kind] += 1;
    onProgress?.(done, total);
  };

  onProgress?.(0, total);

  // Drive ONE alignment paragraph to a settled 200 (204 = enqueued, retry).
  const settleAlign = async (url: string): Promise<Response | null> => {
    for (let attempt = 0; attempt < alignAttempts; attempt++) {
      if (signal?.aborted) return null;
      let res: Response;
      try {
        res = await fetch(url, signal ? { signal } : undefined);
      } catch {
        return null; // network down mid-download — give up this paragraph (best-effort)
      }
      if (res.status === 200) return res;
      if (res.status !== 204) return null; // a real error — don't hammer it
      if (attempt < alignAttempts - 1) await sleep(alignDelayMs);
    }
    return null;
  };

  const processItem = async (item: DownloadItem) => {
    if (signal?.aborted) return;
    if (await cacheHas(item.url)) {
      advance(item, true); // resume: already warmed
      return;
    }
    if (item.kind === "align") {
      const res = await settleAlign(item.url);
      if (res) {
        await cachePut(item.url, res);
        advance(item, true);
      } else {
        advance(item, false); // best-effort: estimate covers it offline
      }
      return;
    }
    // audio / snippet payload
    try {
      const res = await fetch(item.url, signal ? { signal } : undefined);
      if (res.status === 200) {
        await cachePut(item.url, res);
        advance(item, true);
      } else {
        advance(item, false);
      }
    } catch {
      advance(item, false);
    }
  };

  const byKind = (k: DownloadItem["kind"]) => items.filter((i) => i.kind === k);

  // Audio first (the essential), then alignment in batches, then the payload.
  await mapPool(byKind("audio"), alignBatchSize, processItem, signal);
  if (!signal?.aborted) await mapPool(byKind("align"), alignBatchSize, processItem, signal);
  if (!signal?.aborted) await mapPool(byKind("snippet"), 1, processItem, signal);

  const audioComplete = cached.audio === counts.audio && counts.audio > 0;
  const payloadComplete = cached.snippet === counts.snippet;
  const alignComplete = cached.align === counts.align;
  return {
    ok: audioComplete && payloadComplete && !signal?.aborted,
    audioComplete,
    alignComplete,
    aborted: !!signal?.aborted,
    done,
    total,
  };
}
