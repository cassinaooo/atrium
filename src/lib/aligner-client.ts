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
  /** Tee one raw s16le PCM chunk to the aligner (non-blocking; drops on a dead stream). */
  onPcm: (pcm: Buffer) => void;
  /** Signal end-of-audio so the aligner writes the canonical object + final row. */
  end: () => void;
}

// Wire format mirrors the aligner's /align/stream: a length-prefixed JSON metadata
// header [uint32 BE len][json] then raw s16le PCM frames; stream close = EOS.
function frameHeader(meta: AlignStreamMeta): Uint8Array {
  const json = Buffer.from(JSON.stringify(meta), "utf-8");
  const header = Buffer.alloc(4);
  header.writeUInt32BE(json.length, 0);
  return new Uint8Array(Buffer.concat([header, json]));
}

// Opens a streaming POST to the aligner and returns a handle the TTS route feeds PCM
// to as Gemini synthesizes it (the tee). DECOUPLED + best-effort by contract: it never
// throws and never blocks — a slow/failed aligner must not stall the audio the client
// is already playing, so PCM is enqueued into the request-body stream (buffered in
// memory, bounded by the ~paragraph) and the audio path is untouched. Returns null when
// ALIGNER_URL isn't set (feature off / not bootstrapped). The result lands as
// alignment_ready rows + the cached object; this side only produces the bytes.
export function startAlignStream(meta: AlignStreamMeta): AlignStreamHandle | null {
  const base = process.env.ALIGNER_URL?.replace(/\/$/, "");
  if (!base) return null;

  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let dead = false;
  const pending: Uint8Array[] = [];

  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      c.enqueue(frameHeader(meta)); // metadata header first
      for (const chunk of pending) c.enqueue(chunk);
      pending.length = 0;
    },
    cancel() {
      dead = true;
    },
  });

  void sendAlignStream(base, body, meta);

  return {
    onPcm(pcm: Buffer) {
      if (dead) return;
      const u8 = new Uint8Array(pcm);
      try {
        if (controller) controller.enqueue(u8);
        else pending.push(u8);
      } catch {
        dead = true; // request stream errored/closed — stop teeing, audio is unaffected
      }
    },
    end() {
      if (dead) return;
      dead = true;
      try {
        controller?.close();
      } catch {
        /* already closed */
      }
    },
  };
}

async function sendAlignStream(
  base: string,
  body: ReadableStream<Uint8Array>,
  meta: AlignStreamMeta
): Promise<void> {
  const t0 = performance.now();
  try {
    const client = await idClientFor(base);
    // ID token for the ROOT audience (tag URLs reject a tag-URL audience); request still
    // targets `base` (the tag URL). getRequestHeaders() yields a Headers with the
    // `Authorization: Bearer <id>` token.
    const headers = new Headers(await client.getRequestHeaders());
    headers.set("content-type", "application/octet-stream");
    for (const [k, v] of Object.entries(traceHeaders())) headers.set(k, v);
    const res = await fetch(`${base}/align/stream`, {
      method: "POST",
      body,
      // Streaming request body needs half-duplex; not in the lib DOM RequestInit type yet.
      duplex: "half",
      headers,
    } as RequestInit & { duplex: "half" });

    // Drain the NDJSON response so the connection completes cleanly; counts are logged.
    let finalized = 0;
    let done = false;
    if (res.body) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done: d, value } = await reader.read();
        if (d) break;
        buf += dec.decode(value, { stream: true });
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
      }
    }
    logger.info("align.stream_done", {
      audio_key: meta.audio_key,
      seg: meta.seg ?? null,
      finalized,
      done,
      ms: Math.round(performance.now() - t0),
    });
  } catch (err) {
    // Best-effort: a stream failure degrades to the estimate + batch backstop.
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn("align.stream_request_failed", { error: msg, seg: meta.seg ?? null });
  }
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
