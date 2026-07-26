// Bulk-import endpoint for agent-side scripts.
//
// Auth is an EPHEMERAL bearer minted by the begin_import_session MCP tool
// (src/lib/import-session.ts) — derived from the user's MCP OAuth connection,
// insert-only, 30-min TTL. On every request we also require the user to still
// HAVE a live MCP connection, so disconnecting the connector in Settings
// instantly revokes all outstanding import tokens. This is what lets an agent
// import a whole book WITHOUT the text passing through its context and WITHOUT
// the user ever managing tokens: split locally, POST the chunks here.

import { NextResponse } from "next/server";
import { savePassage, SaveContentError } from "@/lib/save-content";
import { addToList } from "@/lib/lists-db";
import { isImportConnectionLive } from "@/lib/mcp-connection";
import { verifyImportToken, ImportTokenError } from "@/lib/import-session";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Mirrors the save_passages MCP tool cap; 10 requests/min × 50 passages is
// ~500 passages/min — ample for a book import, bounded against abuse.
const MAX_PASSAGES_PER_REQUEST = 50;

export const POST = withLogging(async (req) => {
  const authz = req.headers.get("authorization") ?? "";
  const token = authz.startsWith("Bearer ") ? authz.slice("Bearer ".length) : "";
  if (!token) {
    return NextResponse.json({ error: "Missing bearer token" }, { status: 401 });
  }

  let googleId: string;
  let iat: number | null;
  try {
    ({ googleId, iat } = verifyImportToken(token));
  } catch (e) {
    if (e instanceof ImportTokenError) {
      return NextResponse.json({ error: e.message }, { status: 401 });
    }
    throw e;
  }

  // Revocation check: the token only works while the SAME connection generation
  // it was minted from is still live. Disconnect in Settings → every derived
  // import token dies, and a later reconnect does NOT revive it (the fresh grant
  // postdates the token's iat).
  if (!(await isImportConnectionLive(googleId, iat))) {
    return NextResponse.json(
      { error: "MCP connection revoked — reconnect the Atrium connector" },
      { status: 401 }
    );
  }

  if (!rateLimit(`import:${googleId}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const passages = Array.isArray(body?.passages) ? body.passages : [];
  if (passages.length === 0) {
    return NextResponse.json({ error: "No passages provided" }, { status: 400 });
  }
  if (passages.length > MAX_PASSAGES_PER_REQUEST) {
    return NextResponse.json(
      { error: `Too many passages (max ${MAX_PASSAGES_PER_REQUEST} per request)` },
      { status: 400 }
    );
  }
  const listId = typeof body.list_id === "string" && body.list_id ? body.list_id : null;

  const saved: { id: string; title: string }[] = [];
  const errors: { index: number; error: string }[] = [];
  for (const [index, p] of passages.entries()) {
    try {
      const snippet = await savePassage(
        googleId,
        { text: p?.text, title: p?.title, sourceUrl: p?.source_url },
        "agent"
      );
      if (listId) await addToList(googleId, listId, "passage", snippet.id);
      saved.push({ id: snippet.id, title: snippet.title });
    } catch (e) {
      if (e instanceof SaveContentError) {
        errors.push({ index, error: e.message });
      } else if (e instanceof Error && e.message === "List not found") {
        return NextResponse.json({ error: "List not found" }, { status: 404 });
      } else {
        throw e;
      }
    }
  }

  logger.info("import.batch", { saved: saved.length, failed: errors.length, listId });
  return NextResponse.json({ saved, errors });
});
