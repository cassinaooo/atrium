import { NextResponse } from "next/server";
import { auth } from "@/auth";
import {
  getList,
  getListChildren,
  updateList,
  archiveList,
  unarchiveList,
  deleteList,
} from "@/lib/lists-db";
import { audioVersionForSnippet } from "@/lib/audio-cache";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const list = await getList(session.user.id, id);
  if (!list) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { items, snippets } = await getListChildren(session.user.id, list.id);
  // Attach audioVersion like GET /api/snippets so the reader overlay can build
  // TTS URLs / play queues from a list screen exactly as it does from home.
  const withAudio = snippets.map((s) => ({ ...s, audioVersion: audioVersionForSnippet(s) }));

  return NextResponse.json({ list, items, snippets: withAudio });
});

export const PATCH = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  const body = await req.json();

  // Archive/restore cascade to the list's children, so they route through the
  // dedicated transactional helpers — never a bare status column write.
  if (body.archival_status !== undefined) {
    if (body.archival_status === "archived") {
      await archiveList(session.user.id, id);
    } else if (body.archival_status === "active") {
      await unarchiveList(session.user.id, id);
    } else {
      return NextResponse.json({ error: "Invalid archival_status" }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.title !== undefined) {
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 500) : "";
    if (!title) {
      return NextResponse.json({ error: "List name is empty" }, { status: 400 });
    }
    await updateList(session.user.id, id, { title });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
});

export const DELETE = withLogging(async (req, ctx) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await ctx!.params!;
  // Deleting always asks what happens to the children (see lists-db): the
  // client passes the user's dialog choice explicitly — no silent default.
  const mode = new URL(req.url).searchParams.get("mode");
  if (mode !== "delete-items" && mode !== "release-items") {
    return NextResponse.json({ error: "Invalid mode" }, { status: 400 });
  }

  await deleteList(session.user.id, id, mode);
  return NextResponse.json({ ok: true });
});
