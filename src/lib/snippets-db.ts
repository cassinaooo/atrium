import { query, queryOne, execute, buildSet } from "./pg";
import { getUserId, topCollectionPosition } from "./db";
import { logger } from "./logger";
import { mintShortId, isUuid } from "./short-id";

// 'inbox' = a received share's materialized row, server-set only — it lives in
// the recipient's Inbox until saved ('active') or dismissed ('deleted').
export type ArchivalStatus = "active" | "archived" | "deleted" | "inbox";

// Where a snippet came from (analytics only). 'sample' marks the onboarding
// passage seeded on first sign-in (provision-user.ts) — the sample-listening
// funnel keys on it; 'agent' marks MCP-connector saves (save-content.ts).
// Everything authored/pasted/share-accepted is 'user'.
export type SnippetOrigin = "user" | "sample" | "agent";

export interface Snippet {
  id: string;
  user_id: string;
  title: string;
  body_markdown: string;
  // Optional plain-text override of what TTS reads aloud. NULL = derive from
  // the actively-read markdown at play time. Edited on the snippet's Edit screen.
  speech_text: string | null;
  // Optional LLM-refined TTS-friendly markdown ("Refine with LLM"). NULL =
  // unrefined. body_markdown stays canonical; when present this drives display
  // AND speech (see reading-markdown.ts). Revert = null. Cleared automatically
  // when body_markdown is edited (the refinement described the old body).
  refined_markdown: string | null;
  refined_at: string | null;
  refine_prompt_version: string | null;
  // Immutable archive of the originally-pasted HTML. UNTRUSTED — never render.
  raw_html: string | null;
  source_url: string | null;
  position: number;
  // Unified ordering key for the merged "Collection" home (links + snippets in
  // one list); see the matching field on Item and src/lib/collection.ts.
  collection_position: number | null;
  archival_status: ArchivalStatus;
  origin: SnippetOrigin;
  // Short public id for shareable URLs (/p/<short>). Minted at create; the
  // migration backfilled older rows, so null only in pre-migration test seeds.
  short_id: string | null;
  // Sender attribution when this row arrived via a share ("from {name}" on
  // cards/reading view). Survives acceptance; null for self-saved rows.
  shared_by_user_id: string | null;
  shared_by_name: string | null;
  // The list this row belongs to (at most one — see src/lib/lists-db.ts). A
  // row inside a list is hidden from the Collection/Archive queries; only the
  // parent list card shows there. Membership changes go through lists-db, not
  // updateSnippet.
  list_id: string | null;
  created_at: string;
  updated_at: string;
  // Attached by GET /api/snippets (not a DB column): content hash of the spoken
  // text, used client-side to build the TTS audio URL (?v=…). See audio-cache.
  audioVersion?: string;
}

export interface SnippetDraft {
  id: string;
  user_id: string;
  title: string | null;
  body_markdown: string | null;
  raw_html: string | null;
  source_url: string | null;
  created_at: string;
}

// Fields a client is allowed to write when creating a snippet. The refined
// fields are only set server-side (materializing an accepted share that
// carries the sender's refinement) — the snippets POST route doesn't forward
// them from clients.
export type NewSnippet = {
  title: string;
  body_markdown: string;
  speech_text?: string | null;
  refined_markdown?: string | null;
  refine_prompt_version?: string | null;
  raw_html?: string | null;
  source_url?: string | null;
  // Server-set only (the seed passes 'sample', the MCP save path 'agent'); the
  // snippets POST route must never forward a client-supplied origin. Omitted =
  // 'user'.
  origin?: SnippetOrigin;
};

export async function getSnippets(googleId: string): Promise<Snippet[]> {
  const start = Date.now();
  // Single round-trip via a users join (the old PostgREST path resolved the user
  // id in a separate hop first). A missing user → zero rows → [], as before.
  const snippets = await query<Snippet>(
    `select s.* from snippets s
       join users u on u.id = s.user_id
      where u.google_id = $1 and s.archival_status = 'active' and s.list_id is null
      order by s.position asc`,
    [googleId]
  );
  logger.info("db.get_snippets", { count: snippets.length, ms: Date.now() - start });
  return snippets;
}

export async function getArchivedSnippets(googleId: string): Promise<Snippet[]> {
  const start = Date.now();
  const snippets = await query<Snippet>(
    `select s.* from snippets s
       join users u on u.id = s.user_id
      where u.google_id = $1 and s.archival_status = 'archived' and s.list_id is null
      order by s.updated_at desc`,
    [googleId]
  );
  logger.info("db.get_archived_snippets", { count: snippets.length, ms: Date.now() - start });
  return snippets;
}

export async function getSnippet(
  googleId: string,
  id: string
): Promise<Snippet | null> {
  // Single round-trip: join users and filter by google_id, instead of a separate
  // getUserId() query first. On the hot TTS path the extra round-trip was a big
  // chunk of latency (ms_db). select s.* keeps the shape a plain Snippet (no
  // joined owner column to strip).
  //
  // `id` may be the canonical uuid OR a short_id (/p/<short> short links) —
  // branching on shape keeps both lookups on their index (a `id::text = $1`
  // fallback would seq-scan and choke on non-uuid input anyway).
  const byShort = !isUuid(id);
  return queryOne<Snippet>(
    `select s.* from snippets s
       join users u on u.id = s.user_id
      where s.${byShort ? "short_id" : "id"} = $1 and u.google_id = $2
        and s.archival_status <> 'deleted'`,
    [id, googleId]
  );
}

// Smallest position among the user's snippets minus one, so new snippets land
// at the top of the list (same convention as items.getTopPosition).
async function topSnippetPositionForUser(userId: string): Promise<number> {
  const row = await queryOne<{ position: number }>(
    `select position from snippets where user_id = $1 order by position asc limit 1`,
    [userId]
  );
  return row ? row.position - 1 : 0;
}

// googleId-keyed wrapper (mirrors db.getTopPosition) so route handlers can drop
// a restored snippet at the top of the active list without resolving the user
// id themselves.
export async function getTopSnippetPosition(googleId: string): Promise<number> {
  const userId = await getUserId(googleId);
  if (!userId) return 0;
  return topSnippetPositionForUser(userId);
}

export async function createSnippet(
  googleId: string,
  snippet: NewSnippet
): Promise<Snippet> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const position = await topSnippetPositionForUser(userId);
  // Short-id collision (unique index) is ~impossible but loud — one remint retry.
  for (let attempt = 0; ; attempt++) {
    try {
      const created = await queryOne<Snippet>(
        `insert into snippets
           (user_id, title, body_markdown, speech_text, refined_markdown, refined_at,
            refine_prompt_version, raw_html, source_url, position, archival_status, origin,
            short_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11, $12)
         returning *`,
        [
          userId,
          snippet.title,
          snippet.body_markdown,
          snippet.speech_text ?? null,
          snippet.refined_markdown ?? null,
          snippet.refined_markdown ? new Date().toISOString() : null,
          snippet.refined_markdown ? snippet.refine_prompt_version ?? null : null,
          snippet.raw_html ?? null,
          snippet.source_url ?? null,
          position,
          snippet.origin ?? "user",
          mintShortId(),
        ]
      );
      logger.info("db.create_snippet", { ms: Date.now() - start });
      return created as Snippet;
    } catch (error) {
      const unique = (error as { code?: string })?.code === "23505";
      if (unique && attempt === 0) continue;
      logger.error("db.create_snippet_failed", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
      throw error;
    }
  }
}

export async function updateSnippet(
  googleId: string,
  id: string,
  patch: Partial<
    Pick<
      Snippet,
      | "title"
      | "body_markdown"
      | "speech_text"
      | "refined_markdown"
      | "refined_at"
      | "refine_prompt_version"
      | "raw_html"
      | "archival_status"
      | "position"
      | "collection_position"
    >
  >
): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { clause, values } = buildSet(patch, [
    "title",
    "body_markdown",
    "speech_text",
    "refined_markdown",
    "refined_at",
    "refine_prompt_version",
    "raw_html",
    "archival_status",
    "position",
    "collection_position",
  ]);
  if (!clause) return; // nothing to update

  try {
    await execute(
      `update snippets set ${clause} where id = $${values.length + 1} and user_id = $${values.length + 2}`,
      [...values, id, userId]
    );
  } catch (error) {
    logger.error("db.update_snippet_failed", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
    throw error;
  }
  logger.info("db.update_snippet", { fields: Object.keys(patch), ms: Date.now() - start });
}

export async function deleteSnippet(googleId: string, id: string): Promise<void> {
  await updateSnippet(googleId, id, { archival_status: "deleted" });
}

export async function archiveSnippet(googleId: string, id: string): Promise<void> {
  await updateSnippet(googleId, id, { archival_status: "archived" });
}

export async function unarchiveSnippet(googleId: string, id: string): Promise<void> {
  // Restore lands the snippet at the top of the active list (smallest position),
  // the same place a freshly-created snippet goes — see PATCH /api/snippets/[id].
  // Also refresh collection_position so it returns to the top of the merged
  // Collection (mirrors the DB default for a new row).
  const position = await getTopSnippetPosition(googleId);
  await updateSnippet(googleId, id, {
    archival_status: "active",
    position,
    collection_position: topCollectionPosition(),
  });
}

// ----------------------------------------------------------------
// Share-target drafts (transient hand-off; see migration).
// ----------------------------------------------------------------

export async function createDraft(
  googleId: string,
  draft: Pick<SnippetDraft, "title" | "body_markdown" | "raw_html" | "source_url">
): Promise<string> {
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  try {
    const row = await queryOne<{ id: string }>(
      `insert into snippet_drafts (user_id, title, body_markdown, raw_html, source_url)
       values ($1, $2, $3, $4, $5)
       returning id`,
      [userId, draft.title, draft.body_markdown, draft.raw_html, draft.source_url]
    );
    return (row as { id: string }).id;
  } catch (error) {
    logger.error("db.create_draft_failed", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

// Reads a draft and deletes it (single-use). Also best-effort sweeps drafts
// older than 1 hour for this user so abandoned ones don't accumulate.
export async function consumeDraft(
  googleId: string,
  id: string
): Promise<SnippetDraft | null> {
  const userId = await getUserId(googleId);
  if (!userId) return null;

  const draft = await queryOne<SnippetDraft>(
    `select * from snippet_drafts where id = $1 and user_id = $2`,
    [id, userId]
  );
  if (!draft) return null;

  await execute(`delete from snippet_drafts where id = $1 and user_id = $2`, [id, userId]);

  // Best-effort cleanup of stale drafts (older than 1h).
  const cutoff = new Date(Date.now() - 3_600_000).toISOString();
  await execute(`delete from snippet_drafts where user_id = $1 and created_at < $2`, [userId, cutoff]);

  return draft;
}
