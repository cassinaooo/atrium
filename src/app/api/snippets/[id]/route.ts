import { NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  getSnippet,
  updateSnippet,
  deleteSnippet,
  type ArchivalStatus,
} from "@/lib/snippets-db";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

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
  return NextResponse.json({ snippet });
});

export const PATCH = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  // Tolerate an empty / malformed body instead of throwing a 500.
  const body = await req.json().catch(() => ({}));

  // Explicit field whitelist — never forward the raw body to the DB.
  const patch: Record<string, unknown> = {};
  if (typeof body.title === "string") patch.title = body.title.slice(0, 500);
  if (typeof body.body_markdown === "string") patch.body_markdown = body.body_markdown;
  // speech_text: a string sets/updates the spoken-text override; explicit null
  // clears it so TTS reverts to deriving from body_markdown at play time.
  if ("speech_text" in body) {
    if (body.speech_text === null) patch.speech_text = null;
    else if (typeof body.speech_text === "string") patch.speech_text = body.speech_text;
  }
  // raw_html may be re-edited via the editor's raw-HTML escape hatch. It stays
  // the immutable-archive column; it is still never rendered.
  if (typeof body.raw_html === "string") patch.raw_html = body.raw_html;
  const validStatuses: ArchivalStatus[] = ["active", "archived", "deleted"];
  if (validStatuses.includes(body.archival_status)) {
    patch.archival_status = body.archival_status as ArchivalStatus;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
  }

  logger.info("snippet.patch", { fields: Object.keys(patch) });
  await updateSnippet(session.user.id, id, patch);
  return NextResponse.json({ ok: true });
});

export const DELETE = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  await deleteSnippet(session.user.id, id);
  return NextResponse.json({ ok: true });
});
