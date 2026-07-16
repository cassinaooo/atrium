import { query, queryOne, execute } from "./pg";
import { getUserId, getTopPosition, createItem, type Item } from "./db";
import { createSnippet, type Snippet } from "./snippets-db";
import { logger } from "./logger";
import { mintShortId } from "./short-id";
import {
  buildLinkPayload,
  buildSnippetPayload,
  normalizeEmail,
  escapeLikePattern,
  type ShareItemType,
  type ShareStatus,
  type LinkPayload,
  type SnippetPayload,
  type SharePayload,
} from "./share-payload";

export interface Share {
  id: string;
  sender_user_id: string;
  sender_name: string | null;
  recipient_email: string;
  recipient_user_id: string | null;
  item_type: ShareItemType;
  payload: SharePayload;
  status: ShareStatus;
  // Short public id for the share deep link (/i/<short>). Minted at create;
  // older rows were backfilled by the migration.
  short_id: string | null;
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
      where sender_user_id = $1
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

  // Load the owned source row and snapshot it. Scoped to the sender so you can
  // only share your own items (and not deleted ones).
  let payload: SharePayload;
  if (input.itemType === "link") {
    const item = await queryOne<Item>(
      `select * from items where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [input.itemId, senderId]
    );
    if (!item) return { ok: false, error: "not_found" };
    payload = buildLinkPayload(item);
  } else {
    const snippet = await queryOne<Snippet>(
      `select * from snippets where id = $1 and user_id = $2 and archival_status <> 'deleted'`,
      [input.itemId, senderId]
    );
    if (!snippet) return { ok: false, error: "not_found" };
    payload = buildSnippetPayload(snippet);
  }

  const recipientEmail = normalizeEmail(input.recipientEmail);
  const recipient = await findUserByEmail(recipientEmail);
  const status: ShareStatus = recipient ? "received" : "pending";

  try {
    await execute(
      `insert into shares
         (sender_user_id, sender_name, recipient_email, recipient_user_id, item_type, payload, status, short_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [senderId, senderName, recipientEmail, recipient?.id ?? null, input.itemType, payload, status, mintShortId()]
    );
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

// Load a single share addressed to this recipient (any status). Used by the
// in-tab audio route so a recipient can play a shared snippet BEFORE accepting
// it. Scoped to the recipient so you can only play shares sent to you.
export async function getShareForRecipient(
  googleId: string,
  shareId: string
): Promise<Share | null> {
  return queryOne<Share>(
    `select sh.* from shares sh
       join users u on u.id = sh.recipient_user_id
      where sh.id = $1 and u.google_id = $2`,
    [shareId, googleId]
  );
}

// Swipe-left: materialize a received share into the recipient's own library
// (snippet -> Snippets, link -> Links) and mark the share accepted. The copy is
// a normal owned row; for snippets the verbatim body/speech/refined text means
// the TTS cache hits the sender's audio. DEDUPED: if an identical item is
// already in the recipient's active library (same body_markdown for snippets,
// same url for links — e.g. a share-to-self, or the same share sent twice),
// accepting is a NO-OP insert-wise; the share is still marked accepted.
// Returns null if the share isn't claimable.
export async function acceptShare(
  googleId: string,
  shareId: string
): Promise<{ itemType: ShareItemType; deduped: boolean } | null> {
  const userId = await getUserId(googleId);
  if (!userId) return null;

  const share = await queryOne<Share>(
    `select * from shares where id = $1 and recipient_user_id = $2 and status = 'received'`,
    [shareId, userId]
  );
  if (!share) return null;

  const s = share;
  let deduped = false;
  if (s.item_type === "link") {
    const p = s.payload as LinkPayload;
    if (p.url) {
      const existing = await queryOne<{ id: string }>(
        `select id from items where user_id = $1 and url = $2 and archival_status = 'active' limit 1`,
        [userId, p.url]
      );
      deduped = !!existing;
    }
    if (!deduped) {
      const position = await getTopPosition(googleId);
      await createItem(googleId, {
        type: "link",
        title: p.title || "Shared link",
        url: p.url,
        cover_url: p.cover_url,
        excerpt: p.excerpt,
        content_html: p.content_html,
        position,
        is_read: false,
        archival_status: "active",
      });
    }
  } else {
    const p = s.payload as SnippetPayload;
    // Content equality on the canonical body — titles can drift (auto-suggest,
    // edits) but the body IS the snippet.
    const existing = await queryOne<{ id: string }>(
      `select id from snippets where user_id = $1 and body_markdown = $2 and archival_status = 'active' limit 1`,
      [userId, p.body_markdown]
    );
    deduped = !!existing;
    if (!deduped) {
      await createSnippet(googleId, {
        title: p.title || "Shared passage",
        body_markdown: p.body_markdown,
        speech_text: p.speech_text,
        refined_markdown: p.refined_markdown ?? null,
        refine_prompt_version: p.refine_prompt_version ?? null,
        raw_html: p.raw_html,
        source_url: p.source_url,
      });
    }
  }

  await execute(
    `update shares set status = 'accepted' where id = $1 and recipient_user_id = $2`,
    [shareId, userId]
  );

  logger.info("db.accept_share", { item_type: s.item_type, deduped });
  return { itemType: s.item_type, deduped };
}

// Swipe-right: drop a received share from the recipient's account. The sender's
// original is untouched. Returns true if a received share was rejected.
export async function rejectShare(googleId: string, shareId: string): Promise<boolean> {
  const userId = await getUserId(googleId);
  if (!userId) return false;

  const rejected =
    (await execute(
      `update shares set status = 'rejected'
        where id = $1 and recipient_user_id = $2 and status = 'received'`,
      [shareId, userId]
    )) > 0;
  if (rejected) logger.info("db.reject_share", {});
  return rejected;
}

// Claim-on-signup: attach any pending shares for this email to the now-known
// account. Idempotent (runs on every sign-in); pending rows have no
// recipient_user_id yet. recipient_email is stored normalized, so an exact
// match is safe. Returns the number of shares claimed.
export async function claimPendingShares(googleId: string, email: string): Promise<number> {
  const userId = await getUserId(googleId);
  if (!userId) return 0;

  try {
    const count = await execute(
      `update shares set recipient_user_id = $1, status = 'received'
        where recipient_email = $2 and recipient_user_id is null`,
      [userId, normalizeEmail(email)]
    );
    if (count > 0) logger.info("db.claim_pending_shares", { count });
    return count;
  } catch (error) {
    logger.error("db.claim_pending_shares_failed", { error: error instanceof Error ? error.message : String(error) });
    return 0;
  }
}
