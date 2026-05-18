import {
  getLastSyncTime,
  setLastSyncTime,
  upsertOfflineItems,
} from "./offline-db";
import type { Item } from "./db";

export async function syncFromServer(): Promise<Item[]> {
  const since = await getLastSyncTime();
  const url = since ? `/api/items?since=${encodeURIComponent(since)}` : "/api/items";

  const res = await fetch(url);
  if (!res.ok) throw new Error("Sync failed");

  const { items } = await res.json();
  if (items.length > 0) {
    await upsertOfflineItems(items);
    // Track the newest timestamp we received
    const newest = items.reduce((max: string, item: Item) =>
      item.updated_at > max ? item.updated_at : max, items[0].updated_at);
    await setLastSyncTime(newest);
  }

  return items;
}
