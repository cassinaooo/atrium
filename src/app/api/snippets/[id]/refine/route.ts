import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { refineMarkdown, type RefineMarks } from "@/lib/refine";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";
// Long snippets (~90 KB markdown) take Gemini a while to rewrite in full;
// same Pro-plan budget as the TTS route (Hobby caps at 60s).
export const maxDuration = 300;

// "Refine with LLM" — returns a PREVIEW of the TTS-friendly refined markdown.
// Nothing is persisted here: the client shows the preview and, on Accept,
// PATCHes refined_markdown (so a discarded refinement leaves no trace, and the
// canonical body_markdown is never touched at all).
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

  try {
    const marks: RefineMarks = {};
    // Always refine the CANONICAL body (not a previous refinement) so repeated
    // refinements never compound drift.
    const result = await refineMarkdown(snippet.body_markdown, { instructions, marks });
    logger.info("snippet.refine", {
      id,
      chars_in: snippet.body_markdown.length,
      chars_out: result.refinedMarkdown.length,
      prompt_version: result.promptVersion,
      custom_instructions: !!instructions,
      ms_token: Math.round(marks.tokenMs ?? 0),
      ms_model: Math.round(marks.modelMs ?? 0),
      ms_total: Math.round(performance.now() - t0),
    });
    return NextResponse.json({
      refined_markdown: result.refinedMarkdown,
      prompt_version: result.promptVersion,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error("snippet.refine_failed", { id, error: message, ms: Math.round(performance.now() - t0) });
    // 502: the upstream model call failed; the snippet itself is fine.
    return NextResponse.json({ error: "Refinement failed" }, { status: 502 });
  }
});
