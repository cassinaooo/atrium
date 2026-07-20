import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { renderClip } from "@/lib/render-clip";
import { resolveModel, resolveSlot, voiceNameFor } from "@/lib/tts-config";
import { getUserTtsModel } from "@/lib/db";
import { getStoredAlignment } from "@/lib/alignment";
import { requestAlign } from "@/lib/aligner-client";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// Read-through endpoint for a paragraph's forced alignment (spec §3e).
//   HIT  → 200 with the alignment JSON (real ~16 ms timestamps).
//   MISS → 204, and (feature-on) fire a non-blocking align request to Cloud Run;
//          the client keeps using the estimate and refetches on alignment_ready /
//          track change. NEVER blocks on alignment.
// Keyed identically to the audio (sha256 of model+voice+format+spoken-text), so a
// hit means "this exact paragraph's audio is already aligned" — shares/re-reads
// are free.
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
  const seg = Number(segParam);
  // Voice (validated ?voice) folds into the clipKey, so alignment keys off the SAME
  // clip the /tts route synthesized — a non-default voice would otherwise align
  // against the wrong (default) audio.
  const model = resolveModel(await getUserTtsModel(session.user.id));
  const voice = voiceNameFor(model, resolveSlot(new URL(req.url).searchParams.get("voice")));
  // Alignment is per-segment only (spec §5); a segment index is required. renderClip
  // is the single identity source (same spoken/offsets/keys the /tts route + marker
  // stream use), returning null for an out-of-range seg.
  const clip = segParam === null ? null : renderClip(snippet, seg, voice, model);
  if (!clip) {
    return NextResponse.json({ error: "No such segment" }, { status: 400 });
  }

  const { spoken: speechText, offsets, clipKey: key } = clip;

  // Serve a stored alignment whether or not the flag is on (it's correct + free).
  // Keyed on the CURRENT sentence partition (offsets) too, so a re-chunk misses the
  // stale folding and re-aligns instead of serving wrong per-sentence times.
  const alignment = await getStoredAlignment(key, offsets);
  if (alignment) {
    logger.info("align.hit", {
      id,
      seg,
      n_sentences: alignment.sentences.length,
      audio_sec: alignment.audio_sec,
      quality_ok: alignment.quality.ok,
      low_conf_from_index: alignment.quality.low_conf_from_index,
    });
    return NextResponse.json(alignment, {
      status: 200,
      // DON'T cache in the browser. The URL (`/align?seg=N`) is NOT content-addressed
      // — the same URL returns a DIFFERENT alignment after a re-chunk (same text, new
      // sentence offsets → the server object key changes via offsetsTag, but the URL
      // doesn't). An `immutable, max-age=1y` here pinned the STALE alignment in the
      // browser cache across reloads/deploys, masking a re-chunk forever (the bug that
      // made paragraph 11 keep falling back to the estimate). The `useAlignment` hook
      // already caches per session in memory (`got`), so no-store costs only a cheap
      // re-fetch of small JSON on reload — and the server object cache means the
      // aligner is never re-run. Correctness over a marginal cross-reload cache.
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  // Miss: enqueue alignment (best-effort, non-blocking) only when enabled, then
  // tell the client "not yet" so it stays on the estimate and refetches later.
  if (isAlignmentEnabled()) {
    void requestAlign({
      audio_key: key,
      speech_text: speechText,
      sentence_offsets: offsets,
      snippet_id: id,
      seg,
    });
    logger.info("align.miss_enqueued", { id, seg, n_sentences: offsets.length });
  }
  return new NextResponse(null, { status: 204 });
});
