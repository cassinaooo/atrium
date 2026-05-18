import { createServiceClient } from "./supabase";
import { logger } from "./logger";

export type ItemType = "link" | "pdf" | "epub";

export interface Item {
  id: string;
  user_id: string;
  type: ItemType;
  title: string;
  url: string | null;
  cover_url: string | null;
  excerpt: string | null;
  content_html: string | null;
  file_path: string | null;
  position: number;
  is_read: boolean;
  created_at: string;
  updated_at: string;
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
    .order("position", { ascending: true });

  const items = (data as Item[]) ?? [];
  logger.info("db.get_items", { count: items.length, ms: Date.now() - start });
  return items;
}

export async function getItemsSince(
  googleId: string,
  since: string
): Promise<Item[]> {
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) return [];

  const { data } = await db
    .from("items")
    .select("*")
    .eq("user_id", userId)
    .gt("updated_at", since)
    .order("position", { ascending: true });

  const items = (data as Item[]) ?? [];
  logger.info("db.get_items_since", { count: items.length, ms: Date.now() - start });
  return items;
}

export async function createItem(
  googleId: string,
  item: Omit<Item, "id" | "user_id" | "created_at" | "updated_at">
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
  patch: Partial<Pick<Item, "title" | "is_read" | "position">>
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
  const db = createServiceClient();
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { error } = await db
    .from("items")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    logger.error("db.delete_item_failed", { error: error.message, ms: Date.now() - start });
    throw error;
  }

  logger.info("db.delete_item", { ms: Date.now() - start });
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
