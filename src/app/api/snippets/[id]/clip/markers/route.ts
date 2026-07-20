import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { renderClip } from "@/lib/render-clip";
import { resolveModel, resolveSlot, voiceNameFor } from "@/lib/tts-config";
import { getUserTtsModel } from "@/lib/db";
import { getStoredAlignment } from "@/lib/alignment";
import { getLatestAlignmentReady } from "@/lib/alignment-db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
// SHORT bounded relay — a held connection counts against the function duration, so we
// stream for ~one window then close and let the client reopen (its fetch-reader loop) if
// the clip still hasn't settled. Comfortably under the Hobby 60 s cap.
export const maxDuration = 30;

// Read at request time (not module load) so a test can override the cadence without
// fighting ES import hoisting.
const pollMs = () => Number(process.env.CLIP_MARKERS_POLL_MS) || 1000;
const windowMs = () => Number(process.env.CLIP_MARKERS_WINDOW_MS) || 25000;

// The MARKER channel of the unified clip request (the audio channel stays /tts?seg=N →
// MSE). A same-origin streaming endpoint that RELAYS a clip's forced-alignment progress
// to the browser: per-sentence streaming partials as they finalize, then the canonical
// object once it lands. Two deliberate transport choices (see AGENTS.md):
//   - NDJSON over `application/octet-stream` + `no-store, no-transform`, NOT
//     `text/event-stream`/EventSource — Vercel's edge gzip-buffers `text/*`, which would
//     defeat streaming; octet-stream also keeps cookie auth + `x-request-id` telemetry.
//   - PURE READ. It NEVER writes a cache and NEVER enqueues an align (the client's
//     retained poll floor on /align does the enqueue + the ready/exhausted settle). So a
//     client abort / reconnect can't disturb any cache write — the rows it relays are
//     written by the aligner regardless of whether a client is connected (the #118
//     abort-safety invariant).
// Owner-scoped by getSnippet (returns null for a snippet the caller doesn't own) — the
// row read bypasses RLS via pg, so this ownership check is what gates it.
export const GET = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await ctx!.params!;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const segParam = new URL(req.url).searchParams.get("seg");
  // Voice folds into the clipKey so the marker stream aligns the SAME clip the /tts
  // route synthesized for this voice (see the align route for the rationale).
  const model = resolveModel(await getUserTtsModel(session.user.id));
  const voice = voiceNameFor(model, resolveSlot(new URL(req.url).searchParams.get("voice")));
  const clip = segParam === null ? null : renderClip(snippet, Number(segParam), voice, model);
  if (!clip) {
    return NextResponse.json({ error: "No such segment" }, { status: 400 });
  }
  const { clipKey, offsets, seg } = clip;

  const enc = new TextEncoder();
  const line = (event: unknown) => enc.encode(JSON.stringify(event) + "\n");
  let canceled = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const started = Date.now();
      const POLL_MS = pollMs();
      const WINDOW_MS = windowMs();
      // Signature of the last partial emitted, so we only push when it ADVANCES (more
      // sentences finalized / a longer synth-so-far) — never a redundant frame.
      let lastSig = "";
      let partials = 0;
      try {
        for (;;) {
          if (canceled) break;
          // Canonical object in hand → the final answer; emit it and close (instant on a hit).
          const canonical = await getStoredAlignment(clipKey, offsets);
          if (canonical) {
            controller.enqueue(line({ type: "canonical", seg, alignment: canonical }));
            break;
          }
          const row = await getLatestAlignmentReady(id, seg);
          if (row?.sentences && row.sentences.length) {
            const finalized = row.sentences.filter((s) => s.start != null).length;
            const sig = `${finalized}:${row.audio_sec ?? 0}`;
            if (sig !== lastSig) {
              lastSig = sig;
              partials++;
              controller.enqueue(
                line({
                  type: "partial",
                  seg,
                  sentences: row.sentences,
                  audio_sec: row.audio_sec ?? 0,
                  aligner_version: row.aligner_version,
                })
              );
            }
          }
          if (Date.now() - started > WINDOW_MS) {
            // Window elapsed without a canonical — tell the client to reopen (or lean on
            // its poll floor). NOT a failure; the alignment is still landing server-side.
            controller.enqueue(line({ type: "timeout", seg }));
            break;
          }
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      } catch (err) {
        logger.warn("clip.markers_failed", {
          id,
          seg,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        logger.info("clip.markers_done", { id, seg, partials });
        try {
          controller.close();
        } catch {
          /* already closed (client gone) */
        }
      }
    },
    cancel() {
      // Client navigated away / requested a new clip — stop the loop. No cache write to
      // worry about (this endpoint only reads).
      canceled = true;
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      // octet-stream (NOT text/*) so Vercel's edge can't gzip-buffer the stream; the
      // client reads it as NDJSON via a fetch ReadableStream reader.
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-store, no-transform",
    },
  });
});
