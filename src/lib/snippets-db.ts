import { createServiceClient } from "./supabase";
import { getUserId, topCollectionPosition } from "./db";
import { logger } from "./logger";

export type ArchivalStatus = "active" | "archived" | "deleted";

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
};

export async function getSnippets(googleId: string): Promise<Snippet[]> {
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) return [];

  const { data } = await db
    .from("snippets")
    .select("*")
    .eq("user_id", userId)
    .eq("archival_status", "active")
    .order("position", { ascending: true });

  const snippets = (data as Snippet[]) ?? [];
  logger.info("db.get_snippets", { count: snippets.length, ms: Date.now() - start });
  return snippets;
}

export async function getArchivedSnippets(googleId: string): Promise<Snippet[]> {
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) return [];

  const { data } = await db
    .from("snippets")
    .select("*")
    .eq("user_id", userId)
    .eq("archival_status", "archived")
    .order("updated_at", { ascending: false });

  const snippets = (data as Snippet[]) ?? [];
  logger.info("db.get_archived_snippets", { count: snippets.length, ms: Date.now() - start });
  return snippets;
}

export async function getSnippet(
  googleId: string,
  id: string
): Promise<Snippet | null> {
  const db = createServiceClient();
  // Single round-trip: inner-join users and filter by google_id, instead of a
  // separate getUserId() query first. On the hot TTS path the extra round-trip
  // was a big chunk of latency (ms_db). The joined `owner` is stripped before
  // returning so the shape stays a plain Snippet.
  const { data } = await db
    .from("snippets")
    .select("*, owner:users!inner(google_id)")
    .eq("id", id)
    .eq("owner.google_id", googleId)
    .neq("archival_status", "deleted")
    .maybeSingle();

  if (!data) return null;
  // Strip the joined `owner` (used only for the WHERE filter) from the result.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { owner, ...snippet } = data as Snippet & { owner: unknown };
  return snippet as Snippet;
}

// Smallest position among the user's snippets minus one, so new snippets land
// at the top of the list (same convention as items.getTopPosition).
async function topSnippetPositionForUser(userId: string): Promise<number> {
  const db = createServiceClient();
  const { data } = await db
    .from("snippets")
    .select("position")
    .eq("user_id", userId)
    .order("position", { ascending: true })
    .limit(1)
    .single();
  return data ? data.position - 1 : 0;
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
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const position = await topSnippetPositionForUser(userId);
  const { data, error } = await db
    .from("snippets")
    .insert({
      user_id: userId,
      title: snippet.title,
      body_markdown: snippet.body_markdown,
      speech_text: snippet.speech_text ?? null,
      refined_markdown: snippet.refined_markdown ?? null,
      refined_at: snippet.refined_markdown ? new Date().toISOString() : null,
      refine_prompt_version: snippet.refined_markdown
        ? snippet.refine_prompt_version ?? null
        : null,
      raw_html: snippet.raw_html ?? null,
      source_url: snippet.source_url ?? null,
      position,
      archival_status: "active",
    })
    .select()
    .single();

  if (error) {
    logger.error("db.create_snippet_failed", { error: error.message, ms: Date.now() - start });
    throw error;
  }

  logger.info("db.create_snippet", { ms: Date.now() - start });
  return data as Snippet;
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
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { error } = await db
    .from("snippets")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    logger.error("db.update_snippet_failed", { error: error.message, ms: Date.now() - start });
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
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { data, error } = await db
    .from("snippet_drafts")
    .insert({ user_id: userId, ...draft })
    .select("id")
    .single();

  if (error) {
    logger.error("db.create_draft_failed", { error: error.message });
    throw error;
  }
  return (data as { id: string }).id;
}

// Reads a draft and deletes it (single-use). Also best-effort sweeps drafts
// older than 1 hour for this user so abandoned ones don't accumulate.
export async function consumeDraft(
  googleId: string,
  id: string
): Promise<SnippetDraft | null> {
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return null;

  const { data } = await db
    .from("snippet_drafts")
    .select("*")
    .eq("id", id)
    .eq("user_id", userId)
    .single();

  if (!data) return null;

  await db.from("snippet_drafts").delete().eq("id", id).eq("user_id", userId);

  // Best-effort cleanup of stale drafts (older than 1h).
  const cutoff = new Date(Date.now() - 3_600_000).toISOString();
  await db
    .from("snippet_drafts")
    .delete()
    .eq("user_id", userId)
    .lt("created_at", cutoff);

  return data as SnippetDraft;
}
