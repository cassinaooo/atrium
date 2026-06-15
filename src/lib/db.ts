import { createServiceClient } from "./supabase";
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
}

// The signed-in user's editable profile (Settings → Profile).
export async function getUserProfile(googleId: string): Promise<UserProfile | null> {
  const db = createServiceClient();
  const { data } = await db
    .from("users")
    .select("id, google_id, email, name, avatar_url")
    .eq("google_id", googleId)
    .maybeSingle();
  return (data as UserProfile) ?? null;
}

// Update the user's chosen display name. This name drives the avatar initial
// and the "Shared by …" attribution snapshot on future shares.
export async function updateUserName(googleId: string, name: string): Promise<void> {
  const db = createServiceClient();
  const { error } = await db
    .from("users")
    .update({ name })
    .eq("google_id", googleId);
  if (error) {
    logger.error("db.update_user_name_failed", { error: error.message });
    throw error;
  }
  logger.info("db.update_user_name", {});
}

// Resolve db user id from google_id
export async function getUserId(googleId: string): Promise<string | null> {
  const db = createServiceClient();
  const { data } = await db
    .from("users")
    .select("id")
    .eq("google_id", googleId)
    .single();
  return data?.id ?? null;
}

export async function getItems(googleId: string): Promise<Item[]> {
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) return [];

  const { data } = await db
    .from("items")
    .select("*")
    .eq("user_id", userId)
    .eq("archival_status", "active")
    .order("position", { ascending: true });

  const items = (data as Item[]) ?? [];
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
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { data, error } = await db
    .from("items")
    .insert({ ...item, user_id: userId })
    .select()
    .single();

  if (error) {
    logger.error("db.create_item_failed", { type: item.type, error: error.message, ms: Date.now() - start });
    throw error;
  }

  logger.info("db.create_item", { type: item.type, ms: Date.now() - start });
  return data as Item;
}

export async function updateItem(
  googleId: string,
  id: string,
  patch: Partial<Pick<Item, "title" | "is_read" | "position" | "collection_position" | "archival_status">>
): Promise<void> {
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { error } = await db
    .from("items")
    .update(patch)
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    logger.error("db.update_item_failed", { error: error.message, ms: Date.now() - start });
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
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) return [];

  const { data } = await db
    .from("items")
    .select("*")
    .eq("user_id", userId)
    .eq("archival_status", "archived")
    .order("updated_at", { ascending: false });

  const items = (data as Item[]) ?? [];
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
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return 0;

  const { data } = await db
    .from("items")
    .select("position")
    .eq("user_id", userId)
    .order("position", { ascending: true })
    .limit(1)
    .single();

  return data ? data.position - 1 : 0;
}
