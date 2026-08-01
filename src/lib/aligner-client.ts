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

// Tees the paragraph's raw PCM to the aligner. We ACCUMULATE the PCM and send ONE
// BUFFERED POST at end() ([uint32 BE meta-len][meta json][all PCM]) rather than a
// duplex streaming request body: undici's `duplex:'half'` streaming body is unreliable
// from Vercel — it transmits an empty / mis-framed body (verified: the aligner read 0
// bytes / PCM-without-the-header), so the worker never ran. Buffered POSTs transmit a
// complete, ordered body. The aligner therefore runs at synth-END (not live mid-synth,
// which undici can't deliver anyway), streams back per-sentence rows, and writes the
// canonical object. DECOUPLED + best-effort: onPcm never throws/blocks, the audio path
// is untouched, and the result lands as alignment_ready rows + the cached object.
// Returns null without ALIGNER_URL (feature off / not bootstrapped).
export function startAlignStream(meta: AlignStreamMeta): AlignStreamHandle | null {
  const base = process.env.ALIGNER_URL?.replace(/\/$/, "");
  if (!base) return null;

  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let dead = false;

  return {
    onPcm(pcm: Buffer) {
      if (dead) return;
      bytes += pcm.length;
      if (bytes > MAX_TEE_BYTES) {
        dead = true; // overflow — drop the tee; the batch backstop still aligns this clip
        chunks.length = 0;
        return;
      }
      chunks.push(new Uint8Array(pcm)); // copy — pcm is also handed to the fMP4 encoder
    },
    end(): Promise<void> {
      if (dead || chunks.length === 0) {
        dead = true;
        return Promise.resolve();
      }
      dead = true;
      const body = Buffer.concat([frameHeader(meta), ...chunks]);
      chunks.length = 0;
      return sendAlignStream(base, body, meta);
    },
  };
}

// Uploads the buffered PCM and RESOLVES once the body is sent + the aligner has started
// its response (so the TTS route can await this before the function freezes). The NDJSON
// response is drained in the BACKGROUND — the aligner's worker writes the object + rows
// server-side even if we stop reading, so we don't keep the caller blocked for the full
// processing. Never rejects (alignment is an upgrade, never on the critical path).
async function sendAlignStream(base: string, body: Buffer, meta: AlignStreamMeta): Promise<void> {
  const t0 = performance.now();
  let res: Response;
  try {
    const client = await idClientFor(base);
    // ID token for the ROOT audience (tag URLs reject a tag-URL audience); request still
    // targets `base` (the tag URL). getRequestHeaders() yields a Headers with the token.
    const headers = new Headers(await client.getRequestHeaders());
    headers.set("content-type", "application/octet-stream");
    for (const [k, v] of Object.entries(traceHeaders())) headers.set(k, v);
    res = await fetch(`${base}/align/stream`, {
      method: "POST",
      // A Node Buffer is a Uint8Array (a valid BodyInit); the lib DOM types don't model it.
      body,
      headers,
    } as RequestInit);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn("align.stream_request_failed", { error: msg, seg: meta.seg ?? null, bytes: body.length });
    return;
  }
  void drainAlignStream(res, meta, t0);
}

async function drainAlignStream(res: Response, meta: AlignStreamMeta, t0: number): Promise<void> {
  try {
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
      status: res.status,
      finalized,
      done,
      ms: Math.round(performance.now() - t0),
    });
  } catch {
    /* draining is best-effort logging; the aligner finished server-side regardless */
  }
}

// --- PR3: co-located synth relay (the aligner synthesizes + aligns + encodes) --------

export interface SynthRelayMeta {
  audio_key: string;
  speech_text: string;
  sentence_offsets: number[];
  voice?: string;
  model?: string;
  snippet_id?: string;
  seg?: number;
}

// Relay the co-located aligner's `/synth`: it synthesizes the clip, forced-aligns it, and
// streams back fMP4/AAC fragments (the aligner also writes the alignment rows/object). On a
// 200 we return the response body as a ReadableStream, tee-ing the FULL clip to `onComplete`
// (the cache write — Vercel owns it) once the stream ends CLEANLY. The bytes flow to the
// client incrementally; only the cache write waits for completion.
//
// Returns null when the relay is unavailable or DECLINES — no ALIGNER_URL, a non-2xx
// (the aligner returns 502 when synth produced no audio), or a connection failure — so the
// caller falls back to local synth (HARD #5: never a silent-audio regression). A failure
// MID-stream aborts the returned stream WITHOUT calling onComplete, so a truncated clip is
// never cached (mirrors streamSpeechFmp4, which skips its cache write on a mid-flight error).
export async function relaySynthFmp4(
  meta: SynthRelayMeta,
  opts: { onComplete?: (audio: Buffer) => Promise<void> | void } = {}
): Promise<ReadableStream<Uint8Array> | null> {
  const base = process.env.ALIGNER_URL?.replace(/\/$/, "");
  if (!base) return null;

  let res: Response;
  try {
    const client = await idClientFor(base);
    const headers = new Headers(await client.getRequestHeaders());
    headers.set("content-type", "application/json");
    headers.set("accept", "audio/mp4");
    for (const [k, v] of Object.entries(traceHeaders())) headers.set(k, v);
    res = await fetch(`${base}/synth`, { method: "POST", body: JSON.stringify(meta), headers });
  } catch (err) {
    logger.warn("synth.relay_request_failed", {
      error: err instanceof Error ? err.message : String(err),
      seg: meta.seg ?? null,
    });
    return null; // fall back to local synth
  }

  if (!res.ok || !res.body) {
    logger.warn("synth.relay_declined", { status: res.status, seg: meta.seg ?? null });
    await res.body?.cancel().catch(() => {});
    return null; // fall back to local synth
  }

  const upstream = res.body;
  const t0 = performance.now();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const reader = upstream.getReader();
      const collected: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length) {
            collected.push(value);
            bytes += value.length;
            controller.enqueue(value);
          }
        }
        // Clean end → cache the whole clip (best-effort; putCachedAudio logs its own
        // failures and rejects an invalid/truncated object via isValidFmp4).
        try {
          if (opts.onComplete) await opts.onComplete(Buffer.concat(collected));
        } catch {
          /* swallowed — the client already received the audio */
        }
        logger.info("synth.relay_done", {
          audio_key: meta.audio_key, seg: meta.seg ?? null, bytes,
          ms: Math.round(performance.now() - t0),
        });
        controller.close();
      } catch (err) {
        // Mid-stream abort (the aligner failed after the first fragment): surface a media
        // error and DON'T cache the partial clip.
        logger.warn("synth.relay_stream_aborted", {
          audio_key: meta.audio_key, seg: meta.seg ?? null, bytes,
          error: err instanceof Error ? err.message : String(err),
        });
        controller.error(err);
      }
    },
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
    const status = (err as { response?: { status?: number } } | undefined)?.response?.status;
    if (status === 409) {
      // The aligner has no cached audio for this clip yet — the read-through fires on a
      // client miss, which routinely beats synthesis for a not-yet-played paragraph.
      // Expected: the client stays on the estimate and re-polls once the audio lands.
      logger.info("align.request_no_audio", {
        audio_key: body.audio_key,
        seg: body.seg ?? null,
        ms: Math.round(performance.now() - t0),
      });
      return false;
    }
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
