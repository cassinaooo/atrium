import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { streamRefineMarkdown } from "@/lib/refine";
import { REFINE_PROMPT_VERSION } from "@/lib/refine-prompt";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
// Long snippets (~90 KB markdown) take Gemini ~1 min to rewrite in full;
// same Pro-plan budget as the TTS route (Hobby caps at 60s).
export const maxDuration = 300;

// "Refine with LLM" — STREAMS the refined markdown as plain UTF-8 text while
// Gemini generates it, so the Refine tab renders (and plays) sections
// progressively. Nothing is persisted here: the client shows the stream and,
// on Accept, PATCHes refined_markdown — so a discarded refinement leaves no
// trace and the canonical body_markdown is never touched at all.
//
// The prompt version the client must persist on Accept rides in the
// `x-refine-prompt-version` response header (the body is the raw document).
export const POST = withLogging(async (req, ctx) => {
  const t0 = performance.now();
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!snippet.body_markdown.trim()) {
    return NextResponse.json({ error: "Nothing to refine" }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const instructions =
    typeof body.instructions === "string" && body.instructions.trim()
      ? body.instructions.slice(0, 4000)
      : null;
  // Optional ITERATION base: "refine further" re-runs on the PREVIOUS refined
  // text (user-supplied from the streaming preview) instead of the canonical
  // body — so follow-up instructions build on what the user just reviewed.
  // The canonical body_markdown is still never touched. Capped at 2x the
  // body's size as a sanity bound.
  const baseText =
    typeof body.base_text === "string" && body.base_text.trim()
      ? body.base_text.slice(0, Math.max(snippet.body_markdown.length * 2, 20_000))
      : null;

  try {
    // Default: refine the CANONICAL body (a fresh run never compounds drift);
    // with base_text the user explicitly iterates on the previous output.
    // Auth/token resolve inside BEFORE the stream returns, so a credential
    // failure lands in the catch -> 502. A failure MID-stream can't change
    // the sent 200 — it aborts the body and the client keeps the partial
    // text + offers retry.
    const stream = await streamRefineMarkdown(baseText ?? snippet.body_markdown, {
      instructions,
      onComplete: (fullText) => {
        logger.info("snippet.refine", {
          id,
          chars_in: (baseText ?? snippet.body_markdown).length,
          chars_out: fullText.length,
          prompt_version: REFINE_PROMPT_VERSION,
          custom_instructions: !!instructions,
          iteration: !!baseText,
          streamed: true,
          ms_total: Math.round(performance.now() - t0),
        });
      },
    });
    return new NextResponse(stream, {
      status: 200,
      headers: {
        // octet-stream, NOT text/plain: Vercel's edge gzips text/* responses
        // and the compressor buffers the whole body — the stream "worked" but
        // arrived all at once after ~1 min (user-observed on the preview
        // deploy; the TTS stream never hit this because audio/mp4 is not a
        // compressible MIME). The body is still UTF-8 markdown; the client
        // reads it with fetch + TextDecoder and never relies on the type.
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store, no-transform",
        // Belt-and-braces for any buffering proxy in front.
        "X-Accel-Buffering": "no",
        "x-refine-prompt-version": REFINE_PROMPT_VERSION,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("snippet.refine_failed", { id, error: message, ms: Math.round(performance.now() - t0) });
    // 502: the upstream model call failed; the snippet itself is fine.
    return NextResponse.json({ error: "Refinement failed" }, { status: 502 });
  }
});
