import { createServiceClient } from "./supabase";
import { getUserId, getTopPosition, createItem } from "./db";
import { createSnippet } from "./snippets-db";
import { logger } from "./logger";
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
  const db = createServiceClient();
  const { data } = await db
    .from("users")
    .select("id, name, avatar_url")
    // Case-insensitive but LITERAL match — escape `_`/`%` so they aren't
    // treated as wildcards (which could resolve to the wrong account).
    .ilike("email", escapeLikePattern(normalizeEmail(email)))
    .limit(1)
    .maybeSingle();
  return (data as { id: string; name: string | null; avatar_url: string | null } | null) ?? null;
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
  const db = createServiceClient();
  const senderId = await getUserId(googleId);
  if (!senderId) return [];

  const { data } = await db
    .from("shares")
    .select("recipient_email, created_at")
    .eq("sender_user_id", senderId)
    .order("created_at", { ascending: false });

  // Distinct recipient emails, newest first, capped.
  const rows = (data as { recipient_email: string }[] | null) ?? [];
  const emails: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.recipient_email)) continue;
    seen.add(r.recipient_email);
    emails.push(r.recipient_email);
    if (emails.length >= limit) break;
  }
  if (!emails.length) return [];

  // Look up current name/avatar for any of those that have an account (a plain
  // join, not a PostgREST embed — no FK-relationship dependency).
  const { data: users } = await db
    .from("users")
    .select("email, name, avatar_url")
    .in("email", emails);
  const byEmail = new Map(
    ((users as { email: string; name: string | null; avatar_url: string | null }[] | null) ?? []).map(
      (u) => [u.email.toLowerCase(), u] as const
    )
  );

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
  const db = createServiceClient();
  const start = Date.now();
  const senderId = await getUserId(senderGoogleId);
  if (!senderId) throw new Error("User not found");

  // Snapshot the sender's display name for stable "Shared by …" attribution.
  const { data: senderRow } = await db
    .from("users")
    .select("name")
    .eq("id", senderId)
    .maybeSingle();
  const senderName = (senderRow as { name: string | null } | null)?.name ?? null;

  // Load the owned source row and snapshot it. Scoped to the sender so you can
  // only share your own items (and not deleted ones).
  let payload: SharePayload;
  if (input.itemType === "link") {
    const { data: item } = await db
      .from("items")
      .select("*")
      .eq("id", input.itemId)
      .eq("user_id", senderId)
      .neq("archival_status", "deleted")
      .maybeSingle();
    if (!item) return { ok: false, error: "not_found" };
    payload = buildLinkPayload(item);
  } else {
    const { data: snippet } = await db
      .from("snippets")
      .select("*")
      .eq("id", input.itemId)
      .eq("user_id", senderId)
      .neq("archival_status", "deleted")
      .maybeSingle();
    if (!snippet) return { ok: false, error: "not_found" };
    payload = buildSnippetPayload(snippet);
  }

  const recipientEmail = normalizeEmail(input.recipientEmail);
  const recipient = await findUserByEmail(recipientEmail);
  const status: ShareStatus = recipient ? "received" : "pending";

  const { error } = await db.from("shares").insert({
    sender_user_id: senderId,
    sender_name: senderName,
    recipient_email: recipientEmail,
    recipient_user_id: recipient?.id ?? null,
    item_type: input.itemType,
    payload,
    status,
  });

  if (error) {
    logger.error("db.create_share_failed", { error: error.message, ms: Date.now() - start });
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
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return [];

  const { data } = await db
    .from("shares")
    .select("*")
    .eq("recipient_user_id", userId)
    .eq("status", "received")
    .order("created_at", { ascending: false });

  return (data as Share[]) ?? [];
}

// Load a single share addressed to this recipient (any status). Used by the
// in-tab audio route so a recipient can play a shared snippet BEFORE accepting
// it. Scoped to the recipient so you can only play shares sent to you.
export async function getShareForRecipient(
  googleId: string,
  shareId: string
): Promise<Share | null> {
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return null;

  const { data } = await db
    .from("shares")
    .select("*")
    .eq("id", shareId)
    .eq("recipient_user_id", userId)
    .maybeSingle();
  return (data as Share) ?? null;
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
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return null;

  const { data: share } = await db
    .from("shares")
    .select("*")
    .eq("id", shareId)
    .eq("recipient_user_id", userId)
    .eq("status", "received")
    .maybeSingle();
  if (!share) return null;

  const s = share as Share;
  let deduped = false;
  if (s.item_type === "link") {
    const p = s.payload as LinkPayload;
    if (p.url) {
      const { data: existing } = await db
        .from("items")
        .select("id")
        .eq("user_id", userId)
        .eq("url", p.url)
        .eq("archival_status", "active")
        .limit(1)
        .maybeSingle();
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
    const { data: existing } = await db
      .from("snippets")
      .select("id")
      .eq("user_id", userId)
      .eq("body_markdown", p.body_markdown)
      .eq("archival_status", "active")
      .limit(1)
      .maybeSingle();
    deduped = !!existing;
    if (!deduped) {
      await createSnippet(googleId, {
        title: p.title || "Shared snippet",
        body_markdown: p.body_markdown,
        speech_text: p.speech_text,
        refined_markdown: p.refined_markdown ?? null,
        refine_prompt_version: p.refine_prompt_version ?? null,
        raw_html: p.raw_html,
        source_url: p.source_url,
      });
    }
  }

  await db
    .from("shares")
    .update({ status: "accepted" })
    .eq("id", shareId)
    .eq("recipient_user_id", userId);

  logger.info("db.accept_share", { item_type: s.item_type, deduped });
  return { itemType: s.item_type, deduped };
}

// Swipe-right: drop a received share from the recipient's account. The sender's
// original is untouched. Returns true if a received share was rejected.
export async function rejectShare(googleId: string, shareId: string): Promise<boolean> {
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return false;

  const { data } = await db
    .from("shares")
    .update({ status: "rejected" })
    .eq("id", shareId)
    .eq("recipient_user_id", userId)
    .eq("status", "received")
    .select("id");

  const rejected = ((data as { id: string }[]) ?? []).length > 0;
  if (rejected) logger.info("db.reject_share", {});
  return rejected;
}

// Claim-on-signup: attach any pending shares for this email to the now-known
// account. Idempotent (runs on every sign-in); pending rows have no
// recipient_user_id yet. recipient_email is stored normalized, so an exact
// match is safe. Returns the number of shares claimed.
export async function claimPendingShares(googleId: string, email: string): Promise<number> {
  const db = createServiceClient();
  const userId = await getUserId(googleId);
  if (!userId) return 0;

  const { data, error } = await db
    .from("shares")
    .update({ recipient_user_id: userId, status: "received" })
    .eq("recipient_email", normalizeEmail(email))
    .is("recipient_user_id", null)
    .select("id");

  if (error) {
    logger.error("db.claim_pending_shares_failed", { error: error.message });
    return 0;
  }
  const count = ((data as { id: string }[]) ?? []).length;
  if (count > 0) logger.info("db.claim_pending_shares", { count });
  return count;
}
