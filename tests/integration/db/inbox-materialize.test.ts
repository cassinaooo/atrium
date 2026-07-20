// Real-DB tests for inbox-as-rows: a received share MATERIALIZES as a
// recipient-owned snippet/item row (archival_status 'inbox' + shared_by_*),
// Save flips it into the Collection at the top, Dismiss soft-deletes it, and
// /i/<short> resolution is recipient-only. Legacy received shares (no linkage)
// materialize lazily on the first Inbox read.
//
// Needs a real local stack (DATABASE_URL from .env.test); self-skips when no
// DB is wired. Run with `npm run test:db`.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { config as loadEnv } from "dotenv";
import { WebSocket } from "undici";

loadEnv({ path: ".env.test", override: true });
(globalThis as unknown as { WebSocket?: unknown }).WebSocket ??= WebSocket;

import { queryOne, execute } from "@/lib/pg";
import { provisionUser } from "@/lib/provision-user";
import {
  createShare,
  getInboxEntries,
  acceptShare,
  rejectShare,
  resolveShareShortId,
  shareIdForInboxRow,
  type Share,
} from "@/lib/shares-db";
import { createSnippet, getSnippets, type Snippet } from "@/lib/snippets-db";

const DB_URL = process.env.DATABASE_URL ?? "";
const HAS_DB = /^postgres(ql)?:\/\//.test(DB_URL) && !DB_URL.includes("placeholder");
const d = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  console.warn("[db/inbox-materialize] DATABASE_URL not wired — skipping");
}

const suffix = `${process.pid}-${Date.now()}`;
const SENDER = `inbox-sender-${suffix}`;
const RECIPIENT = `inbox-recipient-${suffix}`;
const recipientEmail = `${RECIPIENT}@test.com`;

d("inbox materialization (shares → real rows)", () => {
  let sourceSnippetId = "";

  beforeAll(async () => {
    await provisionUser({ googleId: SENDER, email: `${SENDER}@test.com`, name: "Ana Sender", image: null });
    await provisionUser({ googleId: RECIPIENT, email: recipientEmail, name: "Bob R", image: null });
    const snip = await createSnippet(SENDER, {
      title: "Shared Piece",
      body_markdown: `Inbox body ${suffix}. More words here.`,
    });
    sourceSnippetId = snip.id;
  });

  afterAll(async () => {
    for (const g of [SENDER, RECIPIENT]) {
      await execute(`delete from users where google_id = $1`, [g]);
    }
  });

  async function share(): Promise<Share> {
    const result = await createShare(SENDER, {
      itemType: "snippet",
      itemId: sourceSnippetId,
      recipientEmail,
    });
    expect(result.ok).toBe(true);
    return (await queryOne<Share>(
      `select * from shares where sender_user_id = (select id from users where google_id = $1)
        order by created_at desc limit 1`,
      [SENDER]
    ))!;
  }

  it("createShare to an existing account materializes an 'inbox' row with sender attribution", async () => {
    const sh = await share();
    expect(sh.status).toBe("received");
    expect(sh.short_id).toBeTruthy();
    expect(sh.inbox_snippet_id).toBeTruthy();

    const row = await queryOne<Snippet>(`select * from snippets where id = $1`, [sh.inbox_snippet_id]);
    expect(row).toMatchObject({
      archival_status: "inbox",
      title: "Shared Piece",
      shared_by_name: "Ana Sender",
    });
    // Verbatim copy — the TTS cache-hit invariant.
    expect(row!.body_markdown).toBe(`Inbox body ${suffix}. More words here.`);
    // Inbox rows never leak into the recipient's active Collection.
    const active = await getSnippets(RECIPIENT);
    expect(active.some((s) => s.id === sh.inbox_snippet_id)).toBe(false);

    await rejectShare(RECIPIENT, sh.id); // clean slate for the next tests
  });

  it("Save flips the row into the Collection at the top and marks the share accepted", async () => {
    // A pre-existing active snippet so "top" is a real comparison.
    await createSnippet(RECIPIENT, { title: "Existing", body_markdown: "x" });
    const sh = await share();

    const result = await acceptShare(RECIPIENT, sh.id);
    expect(result).toMatchObject({ itemType: "snippet", rowId: sh.inbox_snippet_id });

    const active = await getSnippets(RECIPIENT);
    expect(active[0]?.id).toBe(sh.inbox_snippet_id); // top of the list
    const after = await queryOne<Share>(`select * from shares where id = $1`, [sh.id]);
    expect(after!.status).toBe("accepted");
  });

  it("Dismiss soft-deletes the row and marks the share rejected", async () => {
    const sh = await share();
    expect(await rejectShare(RECIPIENT, sh.id)).toBe(true);
    const row = await queryOne<Snippet>(`select * from snippets where id = $1`, [sh.inbox_snippet_id]);
    expect(row!.archival_status).toBe("deleted");
    const after = await queryOne<Share>(`select * from shares where id = $1`, [sh.id]);
    expect(after!.status).toBe("rejected");
  });

  it("legacy received shares (no linkage) materialize lazily on the first Inbox read", async () => {
    const sh = await share();
    // Simulate a pre-materialization row.
    await execute(`delete from snippets where id = $1`, [sh.inbox_snippet_id]);
    await execute(`update shares set inbox_snippet_id = null where id = $1`, [sh.id]);

    const entries = await getInboxEntries(RECIPIENT);
    const entry = entries.find((e) => e.shareId === sh.id);
    expect(entry?.snippet?.archival_status).toBe("inbox");
    expect(entry?.snippet?.shared_by_name).toBe("Ana Sender");

    await rejectShare(RECIPIENT, sh.id);
  });

  it("shareIdForInboxRow resolves a row back to its received share (recipient-scoped)", async () => {
    const sh = await share();
    expect(await shareIdForInboxRow(RECIPIENT, "snippet", sh.inbox_snippet_id!)).toBe(sh.id);
    expect(await shareIdForInboxRow(SENDER, "snippet", sh.inbox_snippet_id!)).toBeNull();
    await rejectShare(RECIPIENT, sh.id);
  });

  it("/i/<short> resolution is recipient-only and follows the share across accept/dismiss", async () => {
    const sh = await share();
    const short = sh.short_id!;

    // Recipient opens it → the inbox row.
    expect(await resolveShareShortId(RECIPIENT, short)).toMatchObject({
      ok: true,
      kind: "snippet",
      rowId: sh.inbox_snippet_id,
    });
    // Anyone else (including the sender) → not found.
    expect(await resolveShareShortId(SENDER, short)).toMatchObject({ ok: false });
    expect(await resolveShareShortId(RECIPIENT, "zzzzzzz")).toMatchObject({ ok: false, reason: "not-found" });

    // After accepting, the old link still opens the (now saved) row.
    await acceptShare(RECIPIENT, sh.id);
    expect(await resolveShareShortId(RECIPIENT, short)).toMatchObject({ ok: true, rowId: sh.inbox_snippet_id });

    // A dismissed share's link is dead.
    const sh2 = await share();
    await rejectShare(RECIPIENT, sh2.id);
    expect(await resolveShareShortId(RECIPIENT, sh2.short_id!)).toMatchObject({ ok: false, reason: "dismissed" });
  });

  it("claim-on-signup materializes pending shares", async () => {
    const lateEmail = `inbox-late-${suffix}@test.com`;
    const result = await createShare(SENDER, {
      itemType: "snippet",
      itemId: sourceSnippetId,
      recipientEmail: lateEmail,
    });
    expect(result.ok && result.status).toBe("pending");

    const LATE = `inbox-late-${suffix}`;
    await provisionUser({ googleId: LATE, email: lateEmail, name: "Late", image: null });
    const entries = await getInboxEntries(LATE);
    expect(entries).toHaveLength(1);
    expect(entries[0].snippet?.archival_status).toBe("inbox");
    await execute(`delete from users where google_id = $1`, [LATE]);
  });
});
