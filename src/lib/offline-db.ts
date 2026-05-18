import Dexie, { type Table } from "dexie";
import type { Item } from "./db";

export interface OfflineItem extends Item {
  file_blob?: ArrayBuffer; // for PDFs/EPUBs stored locally
  dirty?: boolean;         // needs sync to server
}

class ReaderDatabase extends Dexie {
  items!: Table<OfflineItem>;
  meta!: Table<{ key: string; value: string }>;

  constructor() {
    super("reader-app");
    this.version(1).stores({
      items: "id, user_id, position, updated_at, dirty",
      meta: "key",
    });
  }
}

export const offlineDb = new ReaderDatabase();

export async function getLastSyncTime(): Promise<string | null> {
  const row = await offlineDb.meta.get("lastSync");
  return row?.value ?? null;
}

export async function setLastSyncTime(ts: string): Promise<void> {
  await offlineDb.meta.put({ key: "lastSync", value: ts });
}

export async function getOfflineItems(): Promise<OfflineItem[]> {
  return offlineDb.items.orderBy("position").toArray();
}

export async function upsertOfflineItems(items: Item[]): Promise<void> {
  await offlineDb.items.bulkPut(items as OfflineItem[]);
}

export async function upsertOfflineItem(item: OfflineItem): Promise<void> {
  await offlineDb.items.put(item);
}

export async function deleteOfflineItem(id: string): Promise<void> {
  await offlineDb.items.delete(id);
}

export async function getDirtyItems(): Promise<OfflineItem[]> {
  return offlineDb.items.where("dirty").equals(1).toArray();
}
