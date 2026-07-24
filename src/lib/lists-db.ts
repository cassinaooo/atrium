import { query, queryOne, execute, buildSet, withTransaction } from "./pg";
import { getUserId, topCollectionPosition, getTopPosition, type Item, type ArchivalStatus } from "./db";
import { getTopSnippetPosition, type Snippet } from "./snippets-db";
import { logger } from "./logger";
import { mintShortId, isUuid } from "./short-id";

// A list is a user-owned named GROUP of existing Articles (items) and Passages
// (snippets). Membership is the single nullable `list_id` FK on the child
// tables — the schema enforces "belongs to at most one list". Children with a
// non-null list_id are excluded from the Collection/Archive queries (only the
// parent list card shows there); inside a list they are ordered by the same
// `collection_position` key the merged Collection uses (unused there while the
// row is in a list), so the reorder machinery is shared. A child's
// archival_status tracks its parent list (archive/restore/share cascade).

export interface List {
  id: string;
  user_id: string;
  title: string;
  position: number;
  collection_position: number | null;
  archival_status: ArchivalStatus;
  short_id: string | null;
  shared_by_user_id: string | null;
  shared_by_name: string | null;
  created_at: string;
  updated_at: string;
}

// List + the live child count the card meta ("List · {n} items") renders.
export interface ListSummary extends List {
  item_count: number;
}

// The child kinds a list can hold, in Collection vocabulary (see collection.ts).
export type ListChildKind = "article" | "passage";

// Soft-deleted children never count; inbox children do (a received list share
// shows its size before it's saved).
const ITEM_COUNT_SQL = `(
  (select count(*) from items i where i.list_id = l.id and i.archival_status <> 'deleted') +
  (select count(*) from snippets s where s.list_id = l.id and s.archival_status <> 'deleted')
)::int as item_count`;

export async function getLists(googleId: string): Promise<ListSummary[]> {
  const start = Date.now();
  const lists = await query<ListSummary>(
    `select l.*, ${ITEM_COUNT_SQL}
       from lists l
       join users u on u.id = l.user_id
      where u.google_id = $1 and l.archival_status = 'active'
      order by l.position asc`,
    [googleId]
  );
  logger.info("db.get_lists", { count: lists.length, ms: Date.now() - start });
  return lists;
}

export async function getArchivedLists(googleId: string): Promise<ListSummary[]> {
  const start = Date.now();
  const lists = await query<ListSummary>(
    `select l.*, ${ITEM_COUNT_SQL}
       from lists l
       join users u on u.id = l.user_id
      where u.google_id = $1 and l.archival_status = 'archived'
      order by l.updated_at desc`,
    [googleId]
  );
  logger.info("db.get_archived_lists", { count: lists.length, ms: Date.now() - start });
  return lists;
}

// `id` may be the canonical uuid OR a short_id, mirroring getSnippet.
export async function getList(googleId: string, id: string): Promise<ListSummary | null> {
  const byShort = !isUuid(id);
  return queryOne<ListSummary>(
    `select l.*, ${ITEM_COUNT_SQL}
       from lists l
       join users u on u.id = l.user_id
      where l.${byShort ? "short_id" : "id"} = $1 and u.google_id = $2
        and l.archival_status <> 'deleted'`,
    [id, googleId]
  );
}

// The list screen's rows: every non-deleted child, ordered by the shared
// collection_position key (nulls fall back to recency, matching orderOf()).
export async function getListChildren(
  googleId: string,
  listId: string
): Promise<{ items: Item[]; snippets: Snippet[] }> {
  const start = Date.now();
  const [items, snippets] = await Promise.all([
    query<Item>(
      `select i.* from items i
         join users u on u.id = i.user_id
        where u.google_id = $1 and i.list_id = $2 and i.archival_status <> 'deleted'
        order by i.collection_position asc nulls last, i.created_at desc`,
      [googleId, listId]
    ),
    query<Snippet>(
      `select s.* from snippets s
         join users u on u.id = s.user_id
        where u.google_id = $1 and s.list_id = $2 and s.archival_status <> 'deleted'
        order by s.collection_position asc nulls last, s.created_at desc`,
      [googleId, listId]
    ),
  ]);
  logger.info("db.get_list_children", {
    items: items.length,
    snippets: snippets.length,
    ms: Date.now() - start,
  });
  return { items, snippets };
}

async function topListPositionForUser(userId: string): Promise<number> {
  const row = await queryOne<{ position: number }>(
    `select position from lists where user_id = $1 order by position asc limit 1`,
    [userId]
  );
  return row ? row.position - 1 : 0;
}

export async function createList(googleId: string, title: string): Promise<List> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const position = await topListPositionForUser(userId);
  // Short-id collision (unique index) is ~impossible but loud — one remint retry,
  // same convention as createSnippet.
  for (let attempt = 0; ; attempt++) {
    try {
      const created = await queryOne<List>(
        `insert into lists (user_id, title, position, short_id)
         values ($1, $2, $3, $4)
         returning *`,
        [userId, title, position, mintShortId()]
      );
      logger.info("db.create_list", { ms: Date.now() - start });
      return created as List;
    } catch (error) {
      const unique = (error as { code?: string })?.code === "23505";
      if (unique && attempt === 0) continue;
      logger.error("db.create_list_failed", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
      throw error;
    }
  }
}

export async function updateList(
  googleId: string,
  id: string,
  patch: Partial<Pick<List, "title" | "position" | "collection_position">>
): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const { clause, values } = buildSet(patch, ["title", "position", "collection_position"]);
  if (!clause) return; // nothing to update

  try {
    await execute(
      `update lists set ${clause} where id = $${values.length + 1} and user_id = $${values.length + 2}`,
      [...values, id, userId]
    );
  } catch (error) {
    logger.error("db.update_list_failed", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
    throw error;
  }
  logger.info("db.update_list", { fields: Object.keys(patch), ms: Date.now() - start });
}

// Archive/restore CASCADE: the list and its (non-deleted) children move
// together, in one transaction, so the pair of states can't diverge.
export async function archiveList(googleId: string, id: string): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  await withTransaction(async (client) => {
    const res = await client.query(
      `update lists set archival_status = 'archived' where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId]
    );
    if (res.rowCount === 0) return;
    await client.query(
      `update items set archival_status = 'archived' where list_id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId]
    );
    await client.query(
      `update snippets set archival_status = 'archived' where list_id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId]
    );
  });
  logger.info("db.archive_list", { ms: Date.now() - start });
}

export async function unarchiveList(googleId: string, id: string): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  // Restore lands the list at the top of the Collection, the same convention as
  // items/snippets (restore-to-top).
  const position = await topListPositionForUser(userId);
  await withTransaction(async (client) => {
    const res = await client.query(
      `update lists set archival_status = 'active', position = $3, collection_position = $4
        where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId, position, topCollectionPosition()]
    );
    if (res.rowCount === 0) return;
    await client.query(
      `update items set archival_status = 'active' where list_id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId]
    );
    await client.query(
      `update snippets set archival_status = 'active' where list_id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId]
    );
  });
  logger.info("db.unarchive_list", { ms: Date.now() - start });
}

// Deleting a list is soft (archival_status 'deleted', rows stay) and asks what
// to do with the children:
//   'delete-items'  — children are soft-deleted with the list.
//   'release-items' — children are released (list_id = null) back to wherever
//                     the list lived: an active list's items return to the
//                     Collection, an archived list's to the Archive. Their
//                     status already tracks the list's, so releasing is just
//                     dropping the FK.
export type DeleteListMode = "delete-items" | "release-items";

export async function deleteList(
  googleId: string,
  id: string,
  mode: DeleteListMode
): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  await withTransaction(async (client) => {
    const res = await client.query(
      `update lists set archival_status = 'deleted' where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [id, userId]
    );
    if (res.rowCount === 0) return;
    if (mode === "delete-items") {
      await client.query(
        `update items set archival_status = 'deleted' where list_id = $1 and user_id = $2`,
        [id, userId]
      );
      await client.query(
        `update snippets set archival_status = 'deleted' where list_id = $1 and user_id = $2`,
        [id, userId]
      );
    } else {
      await client.query(
        `update items set list_id = null where list_id = $1 and user_id = $2`,
        [id, userId]
      );
      await client.query(
        `update snippets set list_id = null where list_id = $1 and user_id = $2`,
        [id, userId]
      );
    }
  });
  logger.info("db.delete_list", { mode, ms: Date.now() - start });
}

const childTable = (kind: ListChildKind) => (kind === "article" ? "items" : "snippets");

// Put an Article/Passage into a list: set the FK, adopt the list's lifecycle
// status, and land at the top of the list (fresh top-of-collection ordering
// value — smaller than every existing child's).
export async function addToList(
  googleId: string,
  listId: string,
  kind: ListChildKind,
  id: string
): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const list = await queryOne<{ id: string; archival_status: string }>(
    `select id, archival_status from lists where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
    [listId, userId]
  );
  if (!list) throw new Error("List not found");

  const status = list.archival_status === "archived" ? "archived" : "active";
  await execute(
    `update ${childTable(kind)} set list_id = $1, archival_status = $2, collection_position = $3
      where id = $4 and user_id = $5 and archival_status <> 'deleted'`,
    [listId, status, topCollectionPosition(), id, userId]
  );
  logger.info("db.add_to_list", { kind, ms: Date.now() - start });
}

// Take an Article/Passage out of its list. The row keeps the status it tracked
// (active list → back to the Collection, archived → back to the Archive); an
// active row returns to the TOP of the Collection, matching restore-to-top.
export async function removeFromList(
  googleId: string,
  kind: ListChildKind,
  id: string
): Promise<void> {
  const start = Date.now();
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const position =
    kind === "article" ? await getTopPosition(googleId) : await getTopSnippetPosition(googleId);
  await execute(
    `update ${childTable(kind)}
        set list_id = null,
            collection_position = $1,
            position = case when archival_status = 'active' then $2 else position end
      where id = $3 and user_id = $4 and list_id is not null`,
    [topCollectionPosition(), position, id, userId]
  );
  logger.info("db.remove_from_list", { kind, ms: Date.now() - start });
}
