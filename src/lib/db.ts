import { query, queryOne, execute, buildSet } from "./pg";
import { logger } from "./logger";

export type ArchivalStatus = "active" | "archived" | "deleted";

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
  created_at: string;
  updated_at: string;
}

export interface UserProfile {
  id: string;
  google_id: string;
  email: string;
  name: string | null;
  avatar_url: string | null;
  // The user's chosen TTS voice (a Vertex voiceName; see src/lib/tts-config.ts).
  // NOT NULL in the DB (defaults to DEFAULT_VOICE), so this is always a string.
  tts_voice: string;
}

// The signed-in user's editable profile (Settings → Profile / Text to speech).
export async function getUserProfile(googleId: string): Promise<UserProfile | null> {
  return queryOne<UserProfile>(
    `select id, google_id, email, name, avatar_url, tts_voice from users where google_id = $1`,
    [googleId]
  );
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

// Persist the user's chosen TTS voice (Settings → Text to speech). Server-side so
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

// Just the user's TTS voice — a lean read for the root layout, which seeds the
// client VoiceProvider on every page load. Returns null for an unknown user; the
// caller resolves that (and any bad value) to DEFAULT_VOICE via resolveVoice().
export async function getUserVoice(googleId: string): Promise<string | null> {
  const row = await queryOne<{ tts_voice: string }>(
    `select tts_voice from users where google_id = $1`,
    [googleId]
  );
  return row?.tts_voice ?? null;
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
      where u.google_id = $1 and i.archival_status = 'active'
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
  item: Omit<Item, "id" | "user_id" | "created_at" | "updated_at" | "favicon_url" | "collection_position"> & {
    favicon_url?: string | null;
  }
): Promise<Item> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  try {
    const created = await queryOne<Item>(
      `insert into items
         (user_id, type, title, url, cover_url, favicon_url, excerpt, content_html, position, is_read, archival_status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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
      where u.google_id = $1 and i.archival_status = 'archived'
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
