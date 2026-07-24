import { query, queryOne, execute, buildSet, withTransaction } from "./pg";
import { createServiceClient } from "./supabase";
import { logger } from "./logger";
import { mintShortId } from "./short-id";

// 'inbox' = a received share's materialized row, server-set only — it lives in
// the recipient's Inbox until saved ('active') or dismissed ('deleted').
export type ArchivalStatus = "active" | "archived" | "deleted" | "inbox";

// Where a link came from (analytics only): 'agent' marks MCP-connector saves
// (save-content.ts); everything saved in-app or via an accepted share is 'user'.
export type ItemOrigin = "user" | "agent";

export interface Item {
  id: string;
  user_id: string;
  type: "link";
  title: string;
  url: string | null;
  cover_url: string | null;
  // The source site's logo (favicon), shown as the card thumbnail. cover_url is
  // still saved (kept for a future offline-reading header) but no longer the
  // thumbnail. Null falls back to an app glyph in the card.
  favicon_url: string | null;
  excerpt: string | null;
  content_html: string | null;
  position: number;
  // Unified ordering key for the merged "Collection" home (links + snippets in
  // one list). Independent of the per-type `position` (kept for the Archive's
  // per-type lists). Nullable for forward-compat; backfilled from -epoch(created_at)
  // and DB-defaulted so new rows land at the top. See src/lib/collection.ts.
  collection_position: number | null;
  is_read: boolean;
  archival_status: ArchivalStatus;
  origin: ItemOrigin;
  // Short public id for shareable URLs. Minted at create; the migration
  // backfilled older rows, so null only in pre-migration test seeds.
  short_id: string | null;
  // Sender attribution when this row arrived via a share ("from {name}" on
  // cards/reading view). Survives acceptance; null for self-saved rows.
  shared_by_user_id: string | null;
  shared_by_name: string | null;
  // The list this row belongs to (at most one — see src/lib/lists-db.ts). A
  // row inside a list is hidden from the Collection/Archive queries; only the
  // parent list card shows there. Membership changes go through lists-db, not
  // updateItem.
  list_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserProfile {
  id: string;
  google_id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  // The user's chosen voice SLOT ('male'/'female'); the concrete Vertex voiceName is
  // derived from (tts_model, slot) — see src/lib/tts-config.ts. NOT NULL (defaults to
  // 'male'), so always a string.
  tts_voice: string;
  // The user's TTS model (server-authoritative, not customer-exposed). NOT NULL
  // (defaults to the GA 'gemini-2.5-pro-tts'); a couple of internal accounts are
  // pinned to 'gemini-3.1-flash-tts-preview'. Part of the audio cache key.
  tts_model: string;
}

// The signed-in user's editable profile (Settings → Profile / Text to speech).
export async function getUserProfile(googleId: string): Promise<UserProfile | null> {
  return queryOne<UserProfile>(
    `select id, google_id, email, name, avatar_url, tts_voice, tts_model from users where google_id = $1`,
    [googleId]
  );
}

// The user's TTS model alone — a cheap indexed read for the synth/align routes,
// which resolve (model, slot) → voiceName per request (the model is part of the
// content-addressed cache key, so it must be server-authoritative). Returns null
// if the user row is missing; callers resolveModel() it (→ DEFAULT_MODEL).
export async function getUserTtsModel(googleId: string): Promise<string | null> {
  const row = await queryOne<{ tts_model: string }>(
    `select tts_model from users where google_id = $1`,
    [googleId]
  );
  return row?.tts_model ?? null;
}

// Update the user's chosen display name. This name drives the avatar initial
// and the "Shared by …" attribution snapshot on future shares.
export async function updateUserName(googleId: string, name: string): Promise<void> {
  try {
    await execute(`update users set name = $1 where google_id = $2`, [name, googleId]);
  } catch (error) {
    logger.error("db.update_user_name_failed", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  logger.info("db.update_user_name", {});
}

// Persist the user's chosen voice SLOT (Settings → Text to speech). Server-side so
// it syncs across the user's devices; the TTS routes read it (via the client) to
// synthesize + cache in that voice. Caller validates against the voice allowlist.
export async function updateUserVoice(googleId: string, voice: string): Promise<void> {
  try {
    await execute(`update users set tts_voice = $1 where google_id = $2`, [voice, googleId]);
  } catch (error) {
    logger.error("db.update_user_voice_failed", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
  logger.info("db.update_user_voice", { voice });
}

// Resolve db user id from google_id
export async function getUserId(googleId: string): Promise<string | null> {
  const row = await queryOne<{ id: string }>(`select id from users where google_id = $1`, [googleId]);
  return row?.id ?? null;
}

export async function getItems(googleId: string): Promise<Item[]> {
  const start = Date.now();
  // Single round-trip: join users by google_id instead of a separate getUserId()
  // pre-query (the old PostgREST path paid two HTTP hops here). A missing user
  // yields zero rows — same observable result as the old "no user → []".
  const items = await query<Item>(
    `select i.* from items i
       join users u on u.id = i.user_id
      where u.google_id = $1 and i.archival_status = 'active' and i.list_id is null
      order by i.position asc`,
    [googleId]
  );
  logger.info("db.get_items", { count: items.length, ms: Date.now() - start });
  return items;
}

export async function createItem(
  googleId: string,
  // favicon_url is optional on input (defaults to NULL) so existing callers —
  // e.g. accepting a shared link, whose payload predates favicons — keep working.
  // collection_position is omitted entirely: the DB default (-epoch(now())) drops
  // every new row at the top of the merged Collection without a write here.
  // origin is optional (defaults to 'user') and server-set only — routes must
  // never forward a client-supplied origin.
  item: Omit<Item, "id" | "user_id" | "created_at" | "updated_at" | "favicon_url" | "collection_position" | "origin" | "short_id" | "shared_by_user_id" | "shared_by_name" | "list_id"> & {
    favicon_url?: string | null;
    origin?: ItemOrigin;
  }
): Promise<Item> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  try {
    const created = await queryOne<Item>(
      `insert into items
         (user_id, type, title, url, cover_url, favicon_url, excerpt, content_html, position, is_read, archival_status, origin, short_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning *`,
      [
        userId,
        item.type,
        item.title,
        item.url,
        item.cover_url,
        item.favicon_url ?? null,
        item.excerpt,
        item.content_html,
        item.position,
        item.is_read,
        item.archival_status,
        item.origin ?? "user",
        mintShortId(),
      ]
    );
    logger.info("db.create_item", { type: item.type, ms: Date.now() - start });
    return created as Item;
  } catch (error) {
    logger.error("db.create_item_failed", { type: item.type, error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
    throw error;
  }
}

export async function updateItem(
  googleId: string,
  id: string,
  patch: Partial<Pick<Item, "title" | "is_read" | "position" | "collection_position" | "archival_status">>
): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { clause, values } = buildSet(patch, ["title", "is_read", "position", "collection_position", "archival_status"]);
  if (!clause) return; // nothing to update (mirrors a no-op PostgREST patch)

  try {
    await execute(
      `update items set ${clause} where id = $${values.length + 1} and user_id = $${values.length + 2}`,
      [...values, id, userId]
    );
  } catch (error) {
    logger.error("db.update_item_failed", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
    throw error;
  }
  logger.info("db.update_item", { ms: Date.now() - start });
}

export async function deleteItem(
  googleId: string,
  id: string
): Promise<void> {
  await updateItem(googleId, id, { archival_status: "deleted" });
}

export async function archiveItem(
  googleId: string,
  id: string
): Promise<void> {
  await updateItem(googleId, id, { archival_status: "archived" });
}

export async function unarchiveItem(
  googleId: string,
  id: string
): Promise<void> {
  // Restore lands the item at the top of the active list (smallest position),
  // the same place a freshly-saved link goes — see PATCH /api/items/[id]. Also
  // refresh collection_position so it returns to the top of the merged Collection
  // (mirrors the DB default for a brand-new row), not its stale pre-archive slot.
  const position = await getTopPosition(googleId);
  await updateItem(googleId, id, { archival_status: "active", position, collection_position: topCollectionPosition() });
}

export async function getArchivedItems(googleId: string): Promise<Item[]> {
  const start = Date.now();
  const items = await query<Item>(
    `select i.* from items i
       join users u on u.id = i.user_id
      where u.google_id = $1 and i.archival_status = 'archived' and i.list_id is null
      order by i.updated_at desc`,
    [googleId]
  );
  logger.info("db.get_archived_items", { count: items.length, ms: Date.now() - start });
  return items;
}

// A fresh top-of-the-merged-Collection ordering value. Mirrors the DB column
// default (-epoch(now())): newest = smallest = top. Used when restoring an
// archived row so it returns to the top of the unified list. See collection.ts.
export function topCollectionPosition(): number {
  return -Date.now() / 1000;
}

// Returns the smallest position value among all user's items
export async function getTopPosition(googleId: string): Promise<number> {
  const row = await queryOne<{ position: number }>(
    `select i.position from items i
       join users u on u.id = i.user_id
      where u.google_id = $1
      order by i.position asc
      limit 1`,
    [googleId]
  );
  return row ? row.position - 1 : 0;
}

// ── Account deletion ─────────────────────────────────────────────────────────
// Best-effort purge of a user's uploaded files. Storage lives outside Postgres,
// so it can't join the DB transaction; a failure here is logged, not fatal (the
// users-row delete is the source of truth for "account gone"). Files are stored
// flat under `reader-files/<userId>/…` (the RLS folder-per-user layout).
async function purgeUserFiles(userId: string): Promise<void> {
  try {
    const db = createServiceClient();
    const { data, error } = await db.storage.from("reader-files").list(userId);
    if (error || !data || data.length === 0) return;
    const paths = data.map((f) => `${userId}/${f.name}`);
    const { error: rmErr } = await db.storage.from("reader-files").remove(paths);
    if (rmErr) logger.warn("account.file_purge_failed", { error: rmErr.message });
  } catch (err) {
    logger.warn("account.file_purge_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// Permanently delete a user's account and all their personal data. Backs
// Settings → Account → Delete account (DELETE /api/account) and the self-serve
// deletion right stated in the Privacy Policy.
//
//   1. Resolve the internal id + email (idempotent: a missing user is a no-op).
//   2. Best-effort purge of their uploaded files.
//   3. In one transaction: delete PENDING shares addressed to their email (these
//      carry the email but have no recipient_user_id yet, so the FK cascade below
//      wouldn't reach them), then delete the users row. ON DELETE CASCADE clears
//      items, snippets, snippet_drafts, shares (sent + received), push
//      subscriptions, alignment_ready rows and OAuth tokens.
//
// Generated TTS audio (snippet-audio) is intentionally NOT purged: it is
// content-addressed (keyed by the text, not the user) and shared across users, so
// it is not personal data and deleting it would evict other users' cached audio.
export async function deleteAccount(googleId: string): Promise<void> {
  const user = await queryOne<{ id: string; email: string }>(
    `select id, email from users where google_id = $1`,
    [googleId]
  );
  if (!user) return;

  await purgeUserFiles(user.id);

  await withTransaction(async (client) => {
    await client.query(
      `delete from shares
        where lower(recipient_email) = lower($1) and recipient_user_id is null`,
      [user.email]
    );
    await client.query(`delete from users where id = $1`, [user.id]);
  });

  logger.info("account.deleted", { userId: user.id });
}
