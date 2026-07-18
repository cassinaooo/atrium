import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getSnippets, getArchivedSnippets, createSnippet } from "@/lib/snippets-db";
import { audioVersionForSnippet } from "@/lib/audio-cache";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { suggestTitleFromBody } from "@/lib/snippet-stats";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const status = new URL(req.url).searchParams.get("status");
  const snippets =
    status === "archived"
      ? await getArchivedSnippets(session.user.id)
      : await getSnippets(session.user.id);

  // Attach the content-addressed audio version so the client can build TTS URLs
  // (and a play queue) without importing the server-only audio-cache/crypto.
  const withAudio = snippets.map((s) => ({ ...s, audioVersion: audioVersionForSnippet(s) }));

  return NextResponse.json({ snippets: withAudio });
});

export const POST = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // 20 snippet saves per minute per user
  if (!rateLimit(`snippet:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json();

  // raw_html is the immutable archive of the pasted clipboard HTML; it is
  // stored verbatim and NEVER rendered.
  const rawHtml =
    typeof body.raw_html === "string" && body.raw_html.trim()
      ? body.raw_html
      : null;

  // body_markdown is canonical. If the client didn't supply it but did supply
  // raw_html, derive it server-side.
  let bodyMarkdown =
    typeof body.body_markdown === "string" ? body.body_markdown : "";
  if (!bodyMarkdown.trim() && rawHtml) {
    bodyMarkdown = htmlToMarkdown(rawHtml);
  }

  if (!bodyMarkdown.trim()) {
    return NextResponse.json({ error: "Passage body is empty" }, { status: 400 });
  }

  const providedTitle =
    typeof body.title === "string" ? body.title.trim() : "";
  const title =
    (providedTitle || suggestTitleFromBody(bodyMarkdown) || "Untitled passage").slice(
      0,
      500
    );

  const sourceUrl =
    typeof body.source_url === "string" && body.source_url.trim()
      ? body.source_url.trim().slice(0, 2048)
      : null;

  // Optional hand-tuned spoken-text override (see snippets.speech_text).
  const speechText =
    typeof body.speech_text === "string" && body.speech_text.trim()
      ? body.speech_text
      : null;

  const snippet = await createSnippet(session.user.id, {
    title,
    body_markdown: bodyMarkdown,
    speech_text: speechText,
    raw_html: rawHtml,
    source_url: sourceUrl,
  });

  return NextResponse.json({ snippet }, { status: 201 });
});
