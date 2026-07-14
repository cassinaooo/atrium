// Real-DB tests for self-serve account deletion (deleteAccount).
//
// deleteAccount() hard-deletes the users row (ON DELETE CASCADE clears the
// dependent tables) and also removes PENDING shares addressed to the user's
// email (which carry the email but have no recipient_user_id yet, so the FK
// cascade wouldn't reach them). This asserts both, against a real stack.
//
// Needs a real local stack (DATABASE_URL from .env.test); like parity.test.ts it
// lives in tests/integration/db/ so the no-services CI `checks` job skips it, and
// it self-skips when no DB is wired. Run with `npm run test:db`.
import { describe, it, expect, afterEach } from "vitest";
import { config as loadEnv } from "dotenv";
import { WebSocket } from "undici";

loadEnv({ path: ".env.test", override: true });
(globalThis as unknown as { WebSocket?: unknown }).WebSocket ??= WebSocket;

import { query, queryOne, execute } from "@/lib/pg";
import { provisionUser } from "@/lib/provision-user";
import { getUserId, deleteAccount } from "@/lib/db";
import { createSnippet } from "@/lib/snippets-db";

const DB_URL = process.env.DATABASE_URL ?? "";
const HAS_DB = /^postgres(ql)?:\/\//.test(DB_URL) && !DB_URL.includes("placeholder");
const d = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  console.warn("[db/account-delete] DATABASE_URL not wired — skipping account-delete tests");
}

const suffix = `${process.pid}-${Date.now()}`;

d("account deletion (deleteAccount)", () => {
  const created: string[] = [];

  afterEach(async () => {
    // Belt-and-braces cleanup in case an assertion aborts before the delete.
    for (const g of created.splice(0)) {
      await execute(`delete from users where google_id = $1`, [g]);
    }
  });

  async function newUser(tag: string) {
    const g = `del-${tag}-${suffix}`;
    created.push(g);
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: tag, image: null });
    return g;
  }

  it("hard-deletes the user and cascades their content", async () => {
    const g = await newUser("owner");
    const userId = (await getUserId(g))!;
    expect(userId).toBeTruthy();

    // Give them content beyond the seeded default passage, plus a push subscription.
    await createSnippet(g, { title: "Mine", body_markdown: "hello", speech_text: null });
    await execute(
      `insert into push_subscriptions (user_id, endpoint, p256dh, auth)
       values ($1, $2, 'k', 'a')`,
      [userId, `https://push.example/${g}`],
    );
    expect((await query(`select 1 from snippets where user_id = $1`, [userId])).length).toBeGreaterThan(0);

    await deleteAccount(g);

    // User row gone → getUserId null, and every dependent table cleared.
    expect(await getUserId(g)).toBeNull();
    expect(await queryOne(`select 1 from users where id = $1`, [userId])).toBeNull();
    expect((await query(`select 1 from snippets where user_id = $1`, [userId])).length).toBe(0);
    expect((await query(`select 1 from items where user_id = $1`, [userId])).length).toBe(0);
    expect(
      (await query(`select 1 from push_subscriptions where user_id = $1`, [userId])).length,
    ).toBe(0);
  });

  it("removes PENDING shares addressed to the deleted user's email", async () => {
    const sender = await newUser("sender");
    const recipient = await newUser("recipient");
    const senderId = (await getUserId(sender))!;
    const recipientEmail = `${recipient}@test.com`;

    // A pending share TO the recipient (no recipient_user_id yet — modelled by
    // NULL, as claim-on-signin would set it). It carries the recipient's email.
    await execute(
      `insert into shares (sender_user_id, sender_name, recipient_email, item_type, payload, status)
       values ($1, 'Sender', $2, 'snippet', '{}'::jsonb, 'pending')`,
      [senderId, recipientEmail],
    );
    expect(
      (await query(`select 1 from shares where recipient_email = $1`, [recipientEmail])).length,
    ).toBe(1);

    await deleteAccount(recipient);

    // The pending share carrying the recipient's email is gone even though it had
    // no recipient_user_id FK to cascade on.
    expect(
      (await query(`select 1 from shares where recipient_email = $1`, [recipientEmail])).length,
    ).toBe(0);
  });

  it("is idempotent for an unknown user", async () => {
    await expect(deleteAccount(`nonexistent-${suffix}`)).resolves.toBeUndefined();
  });
});
