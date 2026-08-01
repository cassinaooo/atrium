import { query, queryOne, execute, withTransaction } from "./pg";
import { getUserId, type Item } from "./db";
import { type Snippet } from "./snippets-db";
import { getListChildren, type List, type ListSummary } from "./lists-db";
import { logger } from "./logger";
import { mintShortId } from "./short-id";
import { mintReferralCode } from "./copy-link";
import { captureServer } from "./telemetry-server";
import {
  buildLinkPayload,
  buildSnippetPayload,
  buildListPayload,
  normalizeEmail,
  escapeLikePattern,
  type ShareItemType,
  type ShareStatus,
  type LinkPayload,
  type SnippetPayload,
  type ListPayload,
  type SharePayload,
} from "./share-payload";

export interface Share {
  id: string;
  sender_user_id: string;
  sender_name: string | null;
  // Null on a Copy-link template row (status 'link') — addressed to nobody.
  recipient_email: string | null;
  recipient_user_id: string | null;
  item_type: ShareItemType;
  payload: SharePayload;
  status: ShareStatus;
  // Short public id for the share deep link (/i/<short>). Minted at create;
  // older rows were backfilled by the migration.
  short_id: string | null;
  // The materialized inbox row (a real recipient-owned snippet/item/list with
  // archival_status 'inbox') this share produced — item_type says which one is
  // set. Null for pending shares and legacy received rows (materialized lazily).
  inbox_snippet_id: string | null;
  inbox_item_id: string | null;
  inbox_list_id: string | null;
  // Copy-link linkage: a claim row points at its template (link_share_id); a
  // template remembers its source row (source_row_id, FK-less) so repeat
  // Copy-link taps reuse one template per (sender, source row, type).
  link_share_id: string | null;
  source_row_id: string | null;
  created_at: string;
  updated_at: string;
  // Attached by GET /api/shares for snippet shares (not a DB column): the
  // content-addressed audio hash, so the client can build the in-tab TTS URL.
  audioVersion?: string;
}

export interface CreateShareInput {
  itemType: ShareItemType;
  itemId: string;
  recipientEmail: string;
}

export type CreateShareResult =
  | {
      ok: true;
      status: ShareStatus;
      recipientName: string | null;
      // For the notification path: who to push to (null until the recipient has
      // an account) + the snapshot fields the message is built from.
      recipientUserId: string | null;
      senderName: string | null;
      title: string;
    }
  | { ok: false; error: "not_found" };

// A recipient the sender has shared with before (or just looked up).
export interface RecentRecipient {
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

// Resolve an email to an existing account (case-insensitive). Returns the row
// id + display name + avatar, or null if nobody has signed up with that address.
async function findUserByEmail(
  email: string
): Promise<{ id: string; name: string | null; avatar_url: string | null } | null> {
  // Case-insensitive but LITERAL match — escape `_`/`%` so they aren't treated
  // as wildcards (which could resolve to the wrong account). PG ILIKE's default
  // escape char is backslash, which is what escapeLikePattern emits.
  return queryOne<{ id: string; name: string | null; avatar_url: string | null }>(
    `select id, name, avatar_url from users where email ilike $1 limit 1`,
    [escapeLikePattern(normalizeEmail(email))]
  );
}

// Confirmation-step lookup: does this email map to an account, and if so, what
// display name + avatar to show? No error either way — a miss just means "pending".
export async function lookupRecipient(
  email: string
): Promise<{ exists: boolean; name: string | null; avatarUrl: string | null }> {
  const found = await findUserByEmail(email);
  return { exists: !!found, name: found?.name ?? null, avatarUrl: found?.avatar_url ?? null };
}

// The sender's most-recent distinct share recipients (for the share sheet's
// quick-pick row). Newest first, deduped by email, capped. Joins users for the
// recipient's current name/avatar when they have an account.
export async function getRecentRecipients(
  googleId: string,
  limit = 6
): Promise<RecentRecipient[]> {
  const senderId = await getUserId(googleId);
  if (!senderId) return [];

  const rows = await query<{ recipient_email: string }>(
    `select recipient_email, created_at from shares
      where sender_user_id = $1 and recipient_email is not null
      order by created_at desc`,
    [senderId]
  );

  // Distinct recipient emails, newest first, capped.
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.recipient_email)) continue;
    seen.add(r.recipient_email);
    emails.push(r.recipient_email);
    if (emails.length >= limit) break;
  }
  if (!emails.length) return [];

  // Look up current name/avatar for any of those that have an account.
  const users = await query<{ email: string; name: string | null; avatar_url: string | null }>(
    `select email, name, avatar_url from users where email = any($1)`,
    [emails]
  );
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u] as const));

  return emails.map((email) => {
    const u = byEmail.get(email.toLowerCase());
    return { email, name: u?.name ?? null, avatarUrl: u?.avatar_url ?? null };
  });
}

// Load the sender-owned source row and snapshot it. Scoped to the sender so
// you can only share your own items (and not deleted ones) — this is the ONLY
// authz layer, per the security conventions. Shared by the email-share and
// Copy-link create paths.
async function snapshotOwnedItem(
  senderGoogleId: string,
  senderId: string,
  input: { itemType: ShareItemType; itemId: string }
): Promise<SharePayload | null> {
  if (input.itemType === "link") {
    const item = await queryOne<Item>(
      `select * from items where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [input.itemId, senderId]
    );
    return item ? buildLinkPayload(item) : null;
  }
  if (input.itemType === "list") {
    // Sharing a list cascades to the children by design: snapshot the list AND
    // every non-deleted child, in display order — the recipient gets ONE list.
    const list = await queryOne<List>(
      `select * from lists where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [input.itemId, senderId]
    );
    if (!list) return null;
    const { items, snippets } = await getListChildren(senderGoogleId, list.id);
    return buildListPayload(list, items, snippets);
  }
  const snippet = await queryOne<Snippet>(
    `select * from snippets where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
    [input.itemId, senderId]
  );
  return snippet ? buildSnippetPayload(snippet) : null;
}

// Share an owned item/snippet with an email. Snapshots a COPY into the share
// row (no live sync). If the recipient already has an account it lands
// 'received' (their Shared tab); otherwise 'pending' until they sign up.
export async function createShare(
  senderGoogleId: string,
  input: CreateShareInput
): Promise<CreateShareResult> {
  const start = Date.now();
  const senderId = await getUserId(senderGoogleId);
  if (!senderId) throw new Error("User not found");

  // Snapshot the sender's display name for stable "Shared by …" attribution.
  const senderRow = await queryOne<{ name: string | null }>(
    `select name from users where id = $1`,
    [senderId]
  );
  const senderName = senderRow?.name ?? null;

  const payload = await snapshotOwnedItem(senderGoogleId, senderId, input);
  if (!payload) return { ok: false, error: "not_found" };

  const recipientEmail = normalizeEmail(input.recipientEmail);
  const recipient = await findUserByEmail(recipientEmail);
  const status: ShareStatus = recipient ? "received" : "pending";

  try {
    const created = await queryOne<Share>(
      `insert into shares
         (sender_user_id, sender_name, recipient_email, recipient_user_id, item_type, payload, status, short_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       returning *`,
      [senderId, senderName, recipientEmail, recipient?.id ?? null, input.itemType, payload, status, mintShortId()]
    );
    // A share landing in an existing account materializes its inbox row right
    // away (real recipient-owned row, archival_status 'inbox') — the Inbox tab
    // and the /i/<short> deep link render from it. Pending shares materialize
    // at claim-on-signup instead. Best-effort: the tab lazily self-heals.
    if (created && status === "received") {
      try {
        await materializeShare(created);
      } catch (err) {
        logger.error("db.materialize_share_failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  } catch (error) {
    logger.error("db.create_share_failed", { error: error instanceof Error ? error.message : String(error), ms: Date.now() - start });
    throw error;
  }

  logger.info("db.create_share", { item_type: input.itemType, status, ms: Date.now() - start });
  return {
    ok: true,
    status,
    recipientName: recipient?.name ?? null,
    recipientUserId: recipient?.id ?? null,
    senderName,
    title: payload.title ?? "",
  };
}

export type CreateLinkShareResult =
  | { ok: true; shortId: string }
  | { ok: false; error: "not_found" };

// Copy link: create (or reuse) the claimable TEMPLATE share for an owned row.
// A template is addressed to nobody (null recipient, status 'link'); any
// signed-in opener of its /i/<short> claims their own copy — multi-claim by
// design (the sender deliberately copied a link to paste wherever they like,
// unlike addressed email shares, which stay recipient-only). Repeat taps
// reuse the one template but re-snapshot the payload, so a link copied after
// an edit shares the current content.
export async function createLinkShare(
  senderGoogleId: string,
  input: { itemType: ShareItemType; itemId: string }
): Promise<CreateLinkShareResult> {
  const senderId = await getUserId(senderGoogleId);
  if (!senderId) throw new Error("User not found");

  // Snapshot FIRST — it is also the ownership check (a deleted or foreign row
  // must not produce/refresh a link).
  const payload = await snapshotOwnedItem(senderGoogleId, senderId, input);
  if (!payload) return { ok: false, error: "not_found" };

  const senderRow = await queryOne<{ name: string | null }>(
    `select name from users where id = $1`,
    [senderId]
  );
  const senderName = senderRow?.name ?? null;

  const existing = await queryOne<{ id: string; short_id: string | null }>(
    `select id, short_id from shares
      where sender_user_id = $1 and source_row_id = $2 and item_type = $3 and status = 'link'`,
    [senderId, input.itemId, input.itemType]
  );
  if (existing?.short_id) {
    await execute(`update shares set payload = $2, sender_name = $3 where id = $1`, [
      existing.id,
      payload,
      senderName,
    ]);
    logger.info("db.link_share_reused", { item_type: input.itemType });
    return { ok: true, shortId: existing.short_id };
  }

  // Retry once on a short_id collision (the unique index makes one loud).
  for (let attempt = 0; ; attempt++) {
    try {
      const created = await queryOne<{ short_id: string }>(
        `insert into shares
           (sender_user_id, sender_name, recipient_email, recipient_user_id,
            item_type, payload, status, short_id, source_row_id)
         values ($1, $2, null, null, $3, $4, 'link', $5, $6)
         returning short_id`,
        [senderId, senderName, input.itemType, payload, mintShortId(), input.itemId]
      );
      logger.info("db.create_link_share", { item_type: input.itemType });
      return { ok: true, shortId: created!.short_id! };
    } catch (error) {
      if (attempt > 0) {
        logger.error("db.create_link_share_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }
  }
}

// The sharer's referral code, minted lazily on first Copy link. Lives in the
// existing referral_codes table, so the signup attribution pipeline
// (applySignupAttribution: ref → referred_by_id) resolves it unchanged.
export async function getOrCreateReferralCode(googleId: string): Promise<string> {
  const userId = await getUserId(googleId);
  if (!userId) throw new Error("User not found");

  const existing = await queryOne<{ code: string }>(
    `select code from referral_codes
      where user_id = $1 and not disabled
      order by created_at asc
      limit 1`,
    [userId]
  );
  if (existing) return existing.code;

  // Retry once on the (astronomically unlikely) code collision.
  for (let attempt = 0; ; attempt++) {
    try {
      const created = await queryOne<{ code: string }>(
        `insert into referral_codes (code, user_id) values ($1, $2) returning code`,
        [mintReferralCode(), userId]
      );
      logger.info("db.referral_code_minted", {});
      return created!.code;
    } catch (error) {
      if (attempt > 0) throw error;
    }
  }
}

// The recipient's "Shared with me" tab: shares addressed to me, not yet
// accepted or rejected. Most-recent first.
export async function getReceivedShares(googleId: string): Promise<Share[]> {
  // Single round-trip via a users join (was getUserId() + a second query).
  return query<Share>(
    `select sh.* from shares sh
       join users u on u.id = sh.recipient_user_id
      where u.google_id = $1 and sh.status = 'received'
      order by sh.created_at desc`,
    [googleId]
  );
}

// ————— Inbox = real rows —————
// A received share MATERIALIZES immediately as a recipient-owned snippet/item
// row with archival_status 'inbox' + shared_by_* sender attribution, so the
// Inbox renders the exact same card/passage components as the Collection and
// the passage is deep-linkable/playable before saving. The copy is verbatim
// (body/speech/refined text), so snippet TTS hits the sender's cached audio.
// Save = flip the row to 'active' at the top of the Collection (share ->
// accepted); Dismiss = soft-delete the row (share -> rejected). The shares
// table stays the pending/claim record and holds the /i/<short> deep-link id.

// Materialize a received share's inbox row and link it on the share. Assumes
// share.recipient_user_id is set. Idempotent via the inbox_* linkage.
async function materializeShare(share: Share): Promise<string | null> {
  if (share.item_type === "snippet" && share.inbox_snippet_id) return share.inbox_snippet_id;
  if (share.item_type === "link" && share.inbox_item_id) return share.inbox_item_id;
  if (share.item_type === "list" && share.inbox_list_id) return share.inbox_list_id;
  if (!share.recipient_user_id) return null;

  if (share.item_type === "list") {
    // One inbox LIST row + every child materialized inside it ('inbox' status,
    // list_id set — so the Inbox shows one list card and nothing leaks into the
    // recipient's Collection until Save). Child order rides collection_position
    // (ascending index = snapshot display order).
    const p = share.payload as ListPayload;
    const listRow = await queryOne<{ id: string }>(
      `insert into lists (user_id, title, position, archival_status, short_id, shared_by_user_id, shared_by_name)
       values ($1, $2, 0, 'inbox', $3, $4, $5)
       returning id`,
      [share.recipient_user_id, p.title || "Shared list", mintShortId(), share.sender_user_id, share.sender_name]
    );
    const listId = listRow!.id;
    for (const [index, child] of p.children.entries()) {
      if (child.kind === "snippet") {
        const c = child.payload;
        await execute(
          `insert into snippets
             (user_id, title, body_markdown, speech_text, refined_markdown, refined_at,
              refine_prompt_version, raw_html, source_url, position, collection_position,
              archival_status, origin, short_id, shared_by_user_id, shared_by_name, list_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, 'inbox', 'user', $11, $12, $13, $14)`,
          [
            share.recipient_user_id,
            c.title || "Shared passage",
            c.body_markdown,
            c.speech_text ?? null,
            c.refined_markdown ?? null,
            c.refined_markdown ? new Date().toISOString() : null,
            c.refined_markdown ? c.refine_prompt_version ?? null : null,
            c.raw_html ?? null,
            c.source_url ?? null,
            index,
            mintShortId(),
            share.sender_user_id,
            share.sender_name,
            listId,
          ]
        );
      } else {
        const c = child.payload;
        await execute(
          `insert into items
             (user_id, type, title, url, cover_url, excerpt, content_html, position,
              collection_position, is_read, archival_status, origin, short_id,
              shared_by_user_id, shared_by_name, list_id)
           values ($1, 'link', $2, $3, $4, $5, $6, 0, $7, false, 'inbox', 'user', $8, $9, $10, $11)`,
          [
            share.recipient_user_id,
            c.title || "Shared article",
            c.url ?? null,
            c.cover_url ?? null,
            c.excerpt ?? null,
            c.content_html ?? null,
            index,
            mintShortId(),
            share.sender_user_id,
            share.sender_name,
            listId,
          ]
        );
      }
    }
    await execute(`update shares set inbox_list_id = $2 where id = $1`, [share.id, listId]);
    return listId;
  }

  if (share.item_type === "snippet") {
    const p = share.payload as SnippetPayload;
    const row = await queryOne<{ id: string }>(
      `insert into snippets
         (user_id, title, body_markdown, speech_text, refined_markdown, refined_at,
          refine_prompt_version, raw_html, source_url, position, archival_status,
          origin, short_id, shared_by_user_id, shared_by_name)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 'inbox', 'user', $10, $11, $12)
       returning id`,
      [
        share.recipient_user_id,
        p.title || "Shared passage",
        p.body_markdown,
        p.speech_text ?? null,
        p.refined_markdown ?? null,
        p.refined_markdown ? new Date().toISOString() : null,
        p.refined_markdown ? p.refine_prompt_version ?? null : null,
        p.raw_html ?? null,
        p.source_url ?? null,
        mintShortId(),
        share.sender_user_id,
        share.sender_name,
      ]
    );
    await execute(`update shares set inbox_snippet_id = $2 where id = $1`, [share.id, row!.id]);
    return row!.id;
  }

  const p = share.payload as LinkPayload;
  const row = await queryOne<{ id: string }>(
    `insert into items
       (user_id, type, title, url, cover_url, excerpt, content_html, position,
        is_read, archival_status, origin, short_id, shared_by_user_id, shared_by_name)
     values ($1, 'link', $2, $3, $4, $5, $6, 0, false, 'inbox', 'user', $7, $8, $9)
     returning id`,
    [
      share.recipient_user_id,
      p.title || "Shared article",
      p.url ?? null,
      p.cover_url ?? null,
      p.excerpt ?? null,
      p.content_html ?? null,
      mintShortId(),
      share.sender_user_id,
      share.sender_name,
    ]
  );
  await execute(`update shares set inbox_item_id = $2 where id = $1`, [share.id, row!.id]);
  return row!.id;
}

export interface InboxEntry {
  shareId: string;
  shareShortId: string | null;
  kind: "passage" | "article" | "list";
  snippet?: Snippet;
  item?: Item;
  list?: ListSummary;
}

// The Inbox tab: every received share's materialized row (legacy received
// shares — from before materialize-at-receive — are materialized here, lazily
// and idempotently). Most-recent first.
export async function getInboxEntries(googleId: string): Promise<InboxEntry[]> {
  const shares = await getReceivedShares(googleId);
  const entries: InboxEntry[] = [];
  for (const share of shares) {
    const rowId =
      share.item_type === "snippet"
        ? share.inbox_snippet_id ?? (await materializeShare(share))
        : share.item_type === "list"
          ? share.inbox_list_id ?? (await materializeShare(share))
          : share.inbox_item_id ?? (await materializeShare(share));
    if (!rowId) continue;
    if (share.item_type === "snippet") {
      const snippet = await queryOne<Snippet>(
        `select * from snippets where id = $1 and archival_status = 'inbox'`,
        [rowId]
      );
      if (snippet) entries.push({ shareId: share.id, shareShortId: share.short_id, kind: "passage", snippet });
    } else if (share.item_type === "list") {
      const list = await queryOne<ListSummary>(
        `select l.*, (
           (select count(*) from items i where i.list_id = l.id and i.archival_status <> 'deleted') +
           (select count(*) from snippets s where s.list_id = l.id and s.archival_status <> 'deleted')
         )::int as item_count
         from lists l where l.id = $1 and l.archival_status = 'inbox'`,
        [rowId]
      );
      if (list) entries.push({ shareId: share.id, shareShortId: share.short_id, kind: "list", list });
    } else {
      const item = await queryOne<Item>(
        `select * from items where id = $1 and archival_status = 'inbox'`,
        [rowId]
      );
      if (item) entries.push({ shareId: share.id, shareShortId: share.short_id, kind: "article", item });
    }
  }
  return entries;
}

// Save: flip the inbox row into the recipient's Collection — top of the list,
// like a freshly-saved row (position = min-1, collection_position mirrors the
// DB default for a new row) — and mark the share accepted.
export async function acceptShare(
  googleId: string,
  shareId: string
): Promise<{ itemType: ShareItemType; rowId: string } | null> {
  const userId = await getUserId(googleId);
  if (!userId) return null;

  const share = await queryOne<Share>(
    `select * from shares where id = $1 and recipient_user_id = $2 and status = 'received'`,
    [shareId, userId]
  );
  if (!share) return null;

  const rowId = await materializeShare(share);
  if (!rowId) return null;

  if (share.item_type === "list") {
    // Save the whole list: the list card lands at the top of the Collection and
    // its children go active WITH it (they stay hidden from the Collection —
    // only the parent card shows). No dedupe for lists.
    await withTransaction(async (client) => {
      await client.query(
        `update lists set
           archival_status = 'active',
           position = (select coalesce(min(position), 1) - 1 from lists where user_id = $2 and archival_status = 'active'),
           collection_position = -extract(epoch from now()),
           updated_at = now()
         where id = $1 and user_id = $2`,
        [rowId, userId]
      );
      await client.query(
        `update items set archival_status = 'active', updated_at = now()
          where list_id = $1 and user_id = $2 and archival_status = 'inbox'`,
        [rowId, userId]
      );
      await client.query(
        `update snippets set archival_status = 'active', updated_at = now()
          where list_id = $1 and user_id = $2 and archival_status = 'inbox'`,
        [rowId, userId]
      );
    });
    await execute(
      `update shares set status = 'accepted' where id = $1 and recipient_user_id = $2`,
      [shareId, userId]
    );
    logger.info("db.accept_share", { item_type: "list" });
    return { itemType: "list", rowId };
  }

  // DEDUPE (kept from the pre-materialization model): if an identical row is
  // already ACTIVE in the recipient's collection (same body for snippets, same
  // url for links — a share-to-self, or the same share sent twice), saving
  // discards the copy instead of duplicating it; the share is still accepted.
  let existingId: string | null = null;
  if (share.item_type === "snippet") {
    const p = share.payload as SnippetPayload;
    const existing = await queryOne<{ id: string }>(
      `select id from snippets where user_id = $1 and body_markdown = $2
        and archival_status = 'active' and id <> $3 limit 1`,
      [userId, p.body_markdown, rowId]
    );
    existingId = existing?.id ?? null;
  } else {
    const p = share.payload as LinkPayload;
    if (p.url) {
      const existing = await queryOne<{ id: string }>(
        `select id from items where user_id = $1 and url = $2
          and archival_status = 'active' and id <> $3 limit 1`,
        [userId, p.url, rowId]
      );
      existingId = existing?.id ?? null;
    }
  }

  const table = share.item_type === "snippet" ? "snippets" : "items";
  if (existingId) {
    await execute(
      `update ${table} set archival_status = 'deleted', updated_at = now()
        where id = $1 and user_id = $2`,
      [rowId, userId]
    );
  } else {
    await execute(
      `update ${table} set
         archival_status = 'active',
         position = (select coalesce(min(position), 1) - 1 from ${table} where user_id = $2 and archival_status = 'active'),
         collection_position = -extract(epoch from now()),
         updated_at = now()
       where id = $1 and user_id = $2`,
      [rowId, userId]
    );
  }
  await execute(
    `update shares set status = 'accepted' where id = $1 and recipient_user_id = $2`,
    [shareId, userId]
  );

  logger.info("db.accept_share", { item_type: share.item_type, deduped: !!existingId });
  return { itemType: share.item_type, rowId: existingId ?? rowId };
}

// Swipe-right: drop a received share from the recipient's account. The sender's
// original is untouched. Returns true if a received share was rejected.
export async function rejectShare(googleId: string, shareId: string): Promise<boolean> {
  const userId = await getUserId(googleId);
  if (!userId) return false;

  const share = await queryOne<Share>(
    `select * from shares where id = $1 and recipient_user_id = $2 and status = 'received'`,
    [shareId, userId]
  );
  if (!share) return false;

  // Soft-delete the materialized inbox row (if any — a legacy received share
  // dismissed before the tab ever materialized it has none). Dismissing a list
  // discards its children with it (cascade, matching share/archive semantics).
  if (share.item_type === "list") {
    const listId = share.inbox_list_id;
    if (listId) {
      await withTransaction(async (client) => {
        await client.query(
          `update lists set archival_status = 'deleted', updated_at = now()
            where id = $1 and user_id = $2 and archival_status = 'inbox'`,
          [listId, userId]
        );
        await client.query(
          `update items set archival_status = 'deleted', updated_at = now()
            where list_id = $1 and user_id = $2 and archival_status = 'inbox'`,
          [listId, userId]
        );
        await client.query(
          `update snippets set archival_status = 'deleted', updated_at = now()
            where list_id = $1 and user_id = $2 and archival_status = 'inbox'`,
          [listId, userId]
        );
      });
    }
  } else {
    const rowId = share.item_type === "snippet" ? share.inbox_snippet_id : share.inbox_item_id;
    if (rowId) {
      const table = share.item_type === "snippet" ? "snippets" : "items";
      await execute(
        `update ${table} set archival_status = 'deleted', updated_at = now()
          where id = $1 and user_id = $2 and archival_status = 'inbox'`,
        [rowId, userId]
      );
    }
  }

  await execute(
    `update shares set status = 'rejected' where id = $1 and recipient_user_id = $2`,
    [shareId, userId]
  );
  logger.info("db.reject_share", {});
  return true;
}

// Resolve an inbox ROW back to its share (the passage screen's Save/Dismiss
// know the row they're rendering, not the share). Recipient-scoped.
export async function shareIdForInboxRow(
  googleId: string,
  kind: "snippet" | "link",
  rowId: string
): Promise<string | null> {
  const col = kind === "snippet" ? "inbox_snippet_id" : "inbox_item_id";
  const row = await queryOne<{ id: string }>(
    `select sh.id from shares sh
       join users u on u.id = sh.recipient_user_id
      where sh.${col} = $1 and u.google_id = $2 and sh.status = 'received'`,
    [rowId, googleId]
  );
  return row?.id ?? null;
}

// A Copy-link template opened by `googleId`: find-or-create the opener's claim
// row (a child 'received' share) — EVERY opener claims, the sender included
// (owner ruling: a self-share lands in the inbox like any other; saving it is
// a no-op via the existing dedupe-on-save). The unique
// (link_share_id, recipient_user_id) index makes a concurrent double-open race
// resolve to one row; an unknown user (can't happen behind auth) → not-found,
// never a throw.
async function resolveLinkTemplate(
  template: Share,
  googleId: string
): Promise<{ ok: false; reason: "not-found" } | { claim: Share }> {
  const me = await queryOne<{ id: string; email: string | null }>(
    `select id, email from users where google_id = $1`,
    [googleId]
  );
  if (!me) return { ok: false, reason: "not-found" };

  const existing = await queryOne<Share>(
    `select * from shares where link_share_id = $1 and recipient_user_id = $2`,
    [template.id, me.id]
  );
  if (existing) return { claim: existing };

  const claim = await queryOne<Share>(
    `insert into shares
       (sender_user_id, sender_name, recipient_email, recipient_user_id,
        item_type, payload, status, short_id, link_share_id)
     values ($1, $2, $3, $4, $5, $6, 'received', $7, $8)
     on conflict (link_share_id, recipient_user_id) where link_share_id is not null
       do nothing
     returning *`,
    [
      template.sender_user_id,
      template.sender_name,
      me.email,
      me.id,
      template.item_type,
      template.payload,
      mintShortId(),
      template.id,
    ]
  );
  if (claim) {
    logger.info("share.link_claimed", { item_type: template.item_type });
    // Server-authoritative growth-loop signal, same event the email path
    // emits from the shares POST route. Best-effort — never fails the claim.
    try {
      await captureServer(me.id, "share.received", { itemType: template.item_type, via: "copy_link" });
    } catch {
      /* best-effort */
    }
    return { claim };
  }
  // Lost the concurrent-claim race — the winner's row is ours to reuse.
  const winner = await queryOne<Share>(
    `select * from shares where link_share_id = $1 and recipient_user_id = $2`,
    [template.id, me.id]
  );
  return winner ? { claim: winner } : { ok: false, reason: "not-found" };
}

// The passage/list title behind a share short id, for the SIGNED-OUT warm
// landing ("Read: {Title}"). Reads only the snapshotted payload title — no
// account, no materialization, no recipient check. Titles are not sensitive
// (owner ruling: anyone holding an app-generated link may see the title); the
// signature on the emitted token is the integrity boundary. Null if unknown.
export async function getShareTitleByShortId(shortId: string): Promise<string | null> {
  const row = await queryOne<{ title: string | null }>(
    `select payload->>'title' as title from shares where short_id = $1`,
    [shortId]
  );
  const title = row?.title?.trim();
  return title ? title : null;
}

// /i/<short> deep link. Addressed (email) shares stay RECIPIENT-ONLY: the
// addressed recipient gets the passage row (materializing if needed — an
// already-accepted share resolves to its saved row so old links keep
// working); anyone else gets 'not-recipient' (the caller shows "Passage not
// found" — we don't leak existence). A Copy-link TEMPLATE (status 'link') is
// the deliberate exception: ANY signed-in opener — the sender included (a
// self-share lands in the inbox; dedupe-on-save keeps it a no-op) — claims
// their own copy (a child 'received' share row, materialized like an email
// share), and re-opens are idempotent.
export async function resolveShareShortId(
  googleId: string,
  shortId: string
): Promise<
  // `inbox`: the resolved row still sits in the Inbox ('received') vs an
  // already-saved row ('accepted' — old links keep working). The /i page uses
  // it to land inbox rows ON the Inbox (reader opens as the overlay, so Back
  // structurally returns there instead of into the login history entry).
  | { ok: true; kind: ShareItemType; rowId: string; inbox: boolean }
  | { ok: false; reason: "not-found" | "not-recipient" | "dismissed" }
> {
  let share = await queryOne<Share & { recipient_google_id: string | null }>(
    `select sh.*, u.google_id as recipient_google_id
       from shares sh
       left join users u on u.id = sh.recipient_user_id
      where sh.short_id = $1`,
    [shortId]
  );
  if (!share) return { ok: false, reason: "not-found" };
  if (share.status === "link") {
    const resolved = await resolveLinkTemplate(share, googleId);
    if (!("claim" in resolved)) return resolved;
    // Fall through to the shared materialize tail with the claimer's row.
    share = { ...resolved.claim, recipient_google_id: googleId };
  } else if (share.recipient_google_id !== googleId) {
    return { ok: false, reason: "not-recipient" };
  }
  if (share.status === "rejected") return { ok: false, reason: "dismissed" };

  const rowId =
    share.item_type === "snippet"
      ? share.inbox_snippet_id
      : share.item_type === "list"
        ? share.inbox_list_id
        : share.inbox_item_id;
  const resolved = rowId ?? (await materializeShare(share));
  if (!resolved) return { ok: false, reason: "not-found" };
  return { ok: true, kind: share.item_type, rowId: resolved, inbox: share.status === "received" };
}

// Claim-on-signup: attach any pending shares for this email to the now-known
// account. Idempotent (runs on every sign-in); pending rows have no
// recipient_user_id yet. recipient_email is stored normalized, so an exact
// match is safe. Returns the number of shares claimed.
export async function claimPendingShares(googleId: string, email: string): Promise<number> {
  const userId = await getUserId(googleId);
  if (!userId) return 0;

  try {
    const claimed = await query<Share>(
      `update shares set recipient_user_id = $1, status = 'received'
        where recipient_email = $2 and recipient_user_id is null
        returning *`,
      [userId, normalizeEmail(email)]
    );
    // Materialize each claimed share's inbox row (best-effort — the Inbox tab
    // lazily self-heals any that fail here).
    for (const share of claimed) {
      try {
        await materializeShare(share);
      } catch (err) {
        logger.error("db.materialize_share_failed", {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    if (claimed.length > 0) logger.info("db.claim_pending_shares", { count: claimed.length });
    return claimed.length;
  } catch (error) {
    logger.error("db.claim_pending_shares_failed", { error: error instanceof Error ? error.message : String(error) });
    return 0;
  }
}
