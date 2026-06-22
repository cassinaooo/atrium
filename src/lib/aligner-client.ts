import { GoogleAuth, type IdTokenClient } from "google-auth-library";
// Server-only module (pulls google-auth-library — never reaches the client bundle),
// so importing the Sentry SDK directly here is consistent with instrumentation.ts'
// server usage and doesn't affect the client seam. Used only to forward the active
// trace headers so the Cloud Run span joins the same Sentry trace.
import { getTraceData } from "@sentry/nextjs";
import { logger } from "./logger";

// Server-only: fires a NON-BLOCKING align request to the Cloud Run aligner with a
// Google ID token (spec §2.4). Cloud Run is deployed --no-allow-unauthenticated;
// Vercel runs as the runtime SA which holds run.invoker, so an ID token minted for
// the service's audience is accepted. No shared secret.
//
// Pulls google-auth-library, so keep it out of any client-reachable import chain
// (only the TTS route's onComplete + the align read-through route call it).

export interface AlignRequestBody {
  audio_key: string;
  speech_text: string;
  sentence_offsets: number[];
  snippet_id?: string;
  seg?: number;
}

// Cloud Run TAG URLs — `https://<tag>---<svc>-<hash>.<region>.run.app`, used by the
// branch-preview aligner (aligner.yml deploy-tagged) — REJECT an ID token whose
// audience is the tag URL ("access token could not be verified"). The audience must
// be the service's ROOT URL; the request still goes to the tag URL (that's what
// routes to the no-traffic revision). Strip the `<tag>---` host prefix for the
// audience only. A non-tagged (prod root) URL has no `---`, so this is a no-op there.
export function tokenAudience(base: string): string {
  return base.replace(/^(https?:\/\/)[^./]*---/, "$1");
}

let cachedClient: { base: string; client: IdTokenClient } | undefined;

// The active trace's propagation headers (`sentry-trace` + `baggage`), or {} when
// there's no trace / Sentry is inactive. Never throws.
function traceHeaders(): Record<string, string> {
  try {
    const data = getTraceData();
    const headers: Record<string, string> = {};
    if (data["sentry-trace"]) headers["sentry-trace"] = data["sentry-trace"];
    if (data.baggage) headers.baggage = data.baggage;
    return headers;
  } catch {
    return {};
  }
}

async function idClientFor(base: string): Promise<IdTokenClient> {
  if (cachedClient && cachedClient.base === base) return cachedClient.client;
  const raw = process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON;
  const auth = raw && raw.trim() ? new GoogleAuth({ credentials: JSON.parse(raw) }) : new GoogleAuth();
  // Audience = the ROOT service URL (tag URLs reject a tag-URL audience); the request
  // itself still targets `base` (the tag URL) so it reaches the tagged revision.
  const client = await auth.getIdTokenClient(tokenAudience(base));
  cachedClient = { base, client };
  return client;
}

// --- Phase 2: streaming tee (live forced alignment during the first play) ----

// Pre-warm the scale-to-zero aligner: fire a non-blocking /healthz so a cold
// instance boots in parallel with synth TTFA (~1s). Best-effort — a miss just means
// the first stream may cold-start and fall back to the batch backstop. No-op without
// ALIGNER_URL. Even with min_instances=1 this is cheap insurance against a cold edge.
export function prewarmAligner(): void {
  const base = process.env.ALIGNER_URL?.replace(/\/$/, "");
  if (!base) return;
  void (async () => {
    try {
      const client = await idClientFor(base);
      await client.request({
        url: `${base}/healthz`,
        method: "GET",
        timeout: 2500,
        signal: AbortSignal.timeout(2500),
      });
    } catch {
      /* best-effort warm — never throws */
    }
  })();
}

export interface AlignStreamMeta {
  audio_key: string;
  speech_text: string;
  sentence_offsets: number[];
  snippet_id?: string;
  seg?: number;
  src_rate?: number; // PCM sample rate (Gemini TTS = 24000)
}

export interface AlignStreamHandle {
  /** Buffer one raw s16le PCM chunk (non-blocking; drops past the per-paragraph cap). */
  onPcm: (pcm: Buffer) => void;
  /** Send the buffered PCM to the aligner. Resolves once the BODY IS UPLOADED (so the
   *  caller can await it before the serverless function freezes); the aligner then
   *  finalizes + writes the object/rows server-side. Awaitable but never rejects. */
  end: () => Promise<void>;
}

// Wire format mirrors the aligner's /align/stream: a length-prefixed JSON metadata
// header [uint32 BE len][json] then raw s16le PCM frames.
function frameHeader(meta: AlignStreamMeta): Buffer {
  const json = Buffer.from(JSON.stringify(meta), "utf-8");
  const header = Buffer.alloc(4);
  header.writeUInt32BE(json.length, 0);
  return Buffer.concat([header, json]);
}

// ~one paragraph of 24 kHz s16le (180 s ≈ 8.6 MB) + headroom; overflow drops the tee.
const MAX_TEE_BYTES = 12 * 1024 * 1024;

// Tees the paragraph's raw PCM to the aligner as a TRULY STREAMED request body — written
// chunk-by-chunk DURING synth via Node's `https.request` (NOT undici `fetch`). This is the
// whole point of "full-streaming": the aligner ingests PCM as Gemini produces it and emits
// per-sentence `alignment_ready` rows during the FIRST play, instead of waiting for the
// entire clip to synthesize. (The old buffered-at-end POST was a #118 workaround for
// undici's broken duplex body — `fetch(body: ReadableStream, duplex:'half')` transmits an
// empty / mis-framed body from Vercel. Node's `http.request` writable body has no such bug:
// a local spike confirmed 1s-spaced writes arrive 1s-spaced. The aligner reads the body
// incrementally — `request.stream()` — as it was originally designed to.)
//
// Wire format unchanged: [uint32 BE meta-len][meta json][raw s16le PCM frames…].
// DECOUPLED + best-effort: onPcm never throws/blocks; a dead/oversized tee just drops (the
// batch backstop still aligns the clip later). `end()` resolves once the body is fully
// FLUSHED (req 'finish'), so the TTS route can await it before the serverless freeze; the
// aligner's daemon worker finishes server-side regardless. Returns null without ALIGNER_URL.
export function startAlignStream(meta: AlignStreamMeta): AlignStreamHandle | null {
  const base = process.env.ALIGNER_URL?.replace(/\/$/, "");
  if (!base) return null;

  const t0 = performance.now();
  let req: import("node:http").ClientRequest | null = null;
  let opening = false;
  let dead = false;
  let endRequested = false;
  let bytes = 0;
  const pending: Buffer[] = []; // PCM buffered until the (async-auth) request is open
  let resolveEnd: () => void = () => {};
  const endPromise = new Promise<void>((r) => (resolveEnd = r));
  let settled = false;
  const settle = () => {
    if (!settled) {
      settled = true;
      resolveEnd();
    }
  };

  const drop = () => {
    dead = true;
    pending.length = 0;
    try {
      req?.destroy();
    } catch {
      /* already gone */
    }
    settle();
  };

  // Lazily open the streamed request on the first PCM chunk (so a clip that produces no
  // PCM never opens a connection). Auth resolves async; until then chunks queue.
  const open = async () => {
    opening = true;
    try {
      const client = await idClientFor(base);
      const url = new URL(`${base}/align/stream`);
      // getRequestHeaders() yields a Web `Headers`; https.request needs a plain record.
      const headers: Record<string, string> = { "content-type": "application/octet-stream" };
      new Headers(await client.getRequestHeaders()).forEach((v, k) => (headers[k] = v));
      for (const [k, v] of Object.entries(traceHeaders())) headers[k] = v;
      // Lazy import keeps node:https off any edge/client trace; this file is server-only.
      const https = await import("node:https");
      if (dead) return;
      req = https.request(
        { method: "POST", hostname: url.hostname, port: url.port || 443, path: url.pathname, headers },
        (res) => void drainNodeResponse(res, meta, t0)
      );
      req.on("error", (err) => {
        logger.warn("align.stream_request_failed", { error: err.message, seg: meta.seg ?? null });
        drop();
      });
      // 'finish' = the whole request body has been flushed to the socket → safe to let the
      // serverless function continue toward freeze; the aligner has (or is receiving) it all.
      req.on("finish", settle);
      req.write(frameHeader(meta));
      for (const c of pending) req.write(c);
      pending.length = 0;
      if (endRequested) req.end();
    } catch (err) {
      logger.warn("align.stream_open_failed", { error: err instanceof Error ? err.message : String(err), seg: meta.seg ?? null });
      drop();
    }
  };

  return {
    onPcm(pcm: Buffer) {
      if (dead) return;
      bytes += pcm.length;
      if (bytes > MAX_TEE_BYTES) {
        drop(); // overflow — the batch backstop still aligns this clip
        return;
      }
      const copy = Buffer.from(pcm); // pcm is also handed to the fMP4 encoder
      if (req) req.write(copy);
      else {
        pending.push(copy);
        if (!opening) void open();
      }
    },
    end(): Promise<void> {
      endRequested = true;
      if (dead) settle();
      else if (req) req.end(); // 'finish' settles endPromise once flushed
      else if (!opening) drop(); // no PCM ever arrived → nothing to send
      // else: open() is in flight; it will req.end() (then 'finish' settles)
      return endPromise;
    },
  };
}

// Drain the aligner's NDJSON response in the BACKGROUND, purely for the summary log — the
// aligner's worker writes the object + alignment_ready rows server-side regardless of
// whether we read this. Node IncomingMessage (we use https.request, not fetch).
function drainNodeResponse(res: import("node:http").IncomingMessage, meta: AlignStreamMeta, t0: number): void {
  let finalized = 0;
  let done = false;
  let buf = "";
  res.setEncoding("utf-8");
  res.on("data", (chunk: string) => {
    buf += chunk;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const evt = JSON.parse(line) as { event?: { sentences?: unknown[]; done?: boolean } };
        if (evt.event?.sentences) finalized += evt.event.sentences.length;
        if (evt.event?.done) done = true;
      } catch {
        /* ignore a partial/garbage line */
      }
    }
  });
  res.on("end", () => {
    logger.info("align.stream_done", {
      audio_key: meta.audio_key,
      seg: meta.seg ?? null,
      status: res.statusCode ?? 0,
      finalized,
      done,
      ms: Math.round(performance.now() - t0),
    });
  });
  res.on("error", () => {
    /* best-effort logging; the aligner finished server-side regardless */
  });
}

// Fire-and-forget: requests alignment for an audio key. Resolves quickly (short
// timeout) and NEVER throws — alignment is an upgrade, never on the critical path.
// No-op (returns false) when ALIGNER_URL isn't configured (feature off / not yet
// bootstrapped), so nothing breaks before the service exists.
export async function requestAlign(body: AlignRequestBody): Promise<boolean> {
  const base = process.env.ALIGNER_URL?.replace(/\/$/, "");
  if (!base) {
    logger.info("align.request_skipped", { reason: "no_aligner_url", seg: body.seg ?? null });
    return false;
  }
  const t0 = performance.now();
  try {
    const client = await idClientFor(base);
    await client.request({
      url: `${base}/align`,
      method: "POST",
      data: body,
      // Don't wait for the (multi-second) alignment to finish — we just need the
      // job enqueued; the result lands in Storage + fires alignment_ready. The
      // gaxios `timeout` alone wasn't bounding the wait in prod (observed 4–28s,
      // likely retries), so also hard-cap with an AbortSignal.
      timeout: 4000,
      signal: AbortSignal.timeout(4000),
      headers: {
        "content-type": "application/json",
        // Forward the active Sentry trace so the aligner's FastAPI integration
        // CONTINUES it — the browser→Next→Cloud Run hop shows as one trace. The
        // gaxios/ID-token client isn't covered by Sentry's auto fetch
        // instrumentation, so we attach the headers explicitly. Safe no-op ({})
        // when there's no active trace / Sentry is off.
        ...traceHeaders(),
      },
    });
    logger.info("align.requested", {
      audio_key: body.audio_key,
      seg: body.seg ?? null,
      n_sentences: body.sentence_offsets.length,
      ms: Math.round(performance.now() - t0),
    });
    return true;
  } catch (err) {
    // A timeout is EXPECTED — the alignment outlives the 4s wait — so it means the
    // job was dispatched and is processing (the result lands in Storage + fires
    // alignment_ready). Log it at info for visibility; genuine wiring errors warn.
    const msg = err instanceof Error ? err.message : String(err);
    if (/timeout|aborted|ECONNABORTED/i.test(msg)) {
      logger.info("align.request_dispatched", {
        audio_key: body.audio_key,
        seg: body.seg ?? null,
        ms: Math.round(performance.now() - t0),
      });
    } else {
      logger.warn("align.request_failed", { error: msg, seg: body.seg ?? null });
    }
    return false;
  }
}
