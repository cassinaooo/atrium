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
