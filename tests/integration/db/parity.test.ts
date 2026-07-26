// Parity tests for the direct-Postgres data path (feature/direct-pg).
//
// These assert that the migrated db modules (which talk to Postgres directly via
// src/lib/pg.ts) return results IDENTICAL to the current PostgREST/HTTP path
// (supabase-js). The supabase-js client is used INLINE as the ground-truth
// "HTTP reference" for each in-scope query; the public db functions are the
// subject under test.
//
// Needs a real local stack (DATABASE_URL + SUPABASE_* from .env.test). It is
// placed in tests/integration/db/ — NOT tests/integration/api/ — so the
// no-services CI `checks` job never runs it; it self-skips when no DB is wired.
//
// TDD: this file imports `@/lib/pg`, which does not exist yet, so the whole file
// fails to collect until the direct-PG path is implemented.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { config as loadEnv } from "dotenv";
import { WebSocket } from "undici";

// Load the real local-stack credentials (override the placeholders tests/setup.ts
// sets, so the HTTP-reference client talks to the live stack, not a stub URL).
loadEnv({ path: ".env.test", override: true });

// supabase-js eagerly constructs a RealtimeClient that needs a global WebSocket;
// Node 20 (this VM / CI's vitest) has none. We never use realtime — this only
// satisfies the constructor for the HTTP-reference client.
(globalThis as unknown as { WebSocket?: unknown }).WebSocket ??= WebSocket;

import { createServiceClient } from "@/lib/supabase";
// The new direct-PG seam (red until src/lib/pg.ts lands).
import { query, queryOne } from "@/lib/pg";

import {
  getUserId,
  getUserProfile,
  getItems,
  getArchivedItems,
  getTopPosition,
  createItem,
  updateItem,
  type Item,
} from "@/lib/db";
import {
  getSnippets,
  getArchivedSnippets,
  getSnippet,
  getTopSnippetPosition,
  createSnippet,
  createDraft,
  consumeDraft,
} from "@/lib/snippets-db";
import {
  getReceivedShares,
  lookupRecipient,
  getRecentRecipients,
} from "@/lib/shares-db";
import {
  savePushSubscription,
  getPushSubscriptionsByUserId,
} from "@/lib/push-db";
import { setStripeCustomerId, applySubscriptionPatch } from "@/lib/subscription-db";
import { provisionUser } from "@/lib/provision-user";

const DB_URL = process.env.DATABASE_URL ?? "";
const HAS_DB = /^postgres(ql)?:\/\//.test(DB_URL) && !DB_URL.includes("placeholder");
const d = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  console.warn("[db/parity] DATABASE_URL not wired — skipping direct-PG parity tests");
}

// Timestamps cross the PostgREST boundary as ISO strings with a `+00:00`
// offset; node-postgres emits the canonical `Z` form. Same instant, different
// spelling — compare *_at fields (and any Date) as epoch ms, everything else
// strictly. This is the one intentional, lossless normalization.
function normalize<T>(value: T): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(normalize);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /_at$/.test(k) && (typeof v === "string" || v instanceof Date)
        ? new Date(v as string).getTime()
        : normalize(v);
    }
    return out;
  }
  return value;
}

const suffix = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const GOOGLE_ID = `parity-${suffix}`;
const EMAIL = `parity-${suffix}@test.com`;
// A recipient that already has an account. Seeded by THIS test (not a shared
// supabase/seed.sql user) so its name is ours to assert — the shared seed users
// get renamed by other specs (e.g. settings-flags.spec.ts), so depending on them is a
// cross-test-isolation trap. See feedback-shared-supabase / feedback-test-quality.
const KNOWN_RECIPIENT_GOOGLE_ID = `parity-recip-${suffix}`;
const KNOWN_RECIPIENT_EMAIL = `parity-recip-${suffix}@test.com`;
const KNOWN_RECIPIENT_NAME = "Known Recipient";
const UNKNOWN_RECIPIENT_EMAIL = `nobody-${suffix}@test.com`;

let userId: string;

d("direct-PG parity", () => {
  beforeAll(async () => {
    const db = createServiceClient();

    // Seed the test user via the HTTP path (path-independent of pg).
    const { data: user, error } = await db
      .from("users")
      .insert({ google_id: GOOGLE_ID, email: EMAIL, name: "Parity User", avatar_url: "https://x/a.png" })
      .select("id")
      .single();
    if (error) throw error;
    userId = (user as { id: string }).id;

    // An isolated recipient account we fully control (name asserted below).
    await db
      .from("users")
      .insert({ google_id: KNOWN_RECIPIENT_GOOGLE_ID, email: KNOWN_RECIPIENT_EMAIL, name: KNOWN_RECIPIENT_NAME });

    // Items: 2 active, 1 archived, 1 deleted.
    await db.from("items").insert([
      { user_id: userId, type: "link", title: "Active A", url: "https://a.test", position: 2, is_read: false, archival_status: "active" },
      { user_id: userId, type: "link", title: "Active B", url: "https://b.test", favicon_url: "https://b/f.ico", excerpt: "ex", content_html: "<p>x</p>", position: 1, is_read: true, archival_status: "active" },
      { user_id: userId, type: "link", title: "Archived", url: "https://c.test", position: 3, is_read: false, archival_status: "archived" },
      { user_id: userId, type: "link", title: "Deleted", url: "https://d.test", position: 4, is_read: false, archival_status: "deleted" },
    ]);

    // Snippets: 2 active, 1 archived, 1 deleted.
    await db.from("snippets").insert([
      { user_id: userId, title: "Snip A", body_markdown: "# A\n\nbody a", position: 2, archival_status: "active" },
      { user_id: userId, title: "Snip B", body_markdown: "body b", speech_text: "spoken b", refined_markdown: "refined b", refined_at: new Date().toISOString(), refine_prompt_version: "v1", raw_html: "<b>b</b>", source_url: "https://src.test", position: 1, archival_status: "active" },
      { user_id: userId, title: "Snip Arch", body_markdown: "arch", position: 3, archival_status: "archived" },
      { user_id: userId, title: "Snip Del", body_markdown: "del", position: 4, archival_status: "deleted" },
    ]);

    // Shares RECEIVED by this user (so getReceivedShares sees them).
    await db.from("shares").insert([
      { sender_user_id: userId, sender_name: "Parity User", recipient_email: EMAIL, recipient_user_id: userId, item_type: "link", payload: { title: "L1", url: "https://l1" }, status: "received" },
      { sender_user_id: userId, sender_name: "Parity User", recipient_email: EMAIL, recipient_user_id: userId, item_type: "snippet", payload: { title: "S1", body_markdown: "b" }, status: "accepted" },
    ]);

    // Shares SENT by this user (for getRecentRecipients): one to a known account, one to an unknown email.
    await db.from("shares").insert([
      { sender_user_id: userId, sender_name: "Parity User", recipient_email: KNOWN_RECIPIENT_EMAIL, recipient_user_id: null, item_type: "link", payload: { title: "to-known" }, status: "pending" },
      { sender_user_id: userId, sender_name: "Parity User", recipient_email: UNKNOWN_RECIPIENT_EMAIL, recipient_user_id: null, item_type: "link", payload: { title: "to-unknown" }, status: "pending" },
    ]);

    // Push subscription.
    await db.from("push_subscriptions").insert({
      user_id: userId, endpoint: `https://push.test/${suffix}`, p256dh: "key-p256", auth: "key-auth",
    });
  });

  afterAll(async () => {
    const db = createServiceClient();
    // Cascade: deleting the user removes items/snippets/shares/push rows.
    if (userId) await db.from("users").delete().eq("id", userId);
    await db.from("users").delete().eq("google_id", KNOWN_RECIPIENT_GOOGLE_ID);
  });

  // ---- helpers: HTTP (PostgREST) ground-truth queries -------------------

  async function httpItems(status: string, orderCol: string, asc: boolean): Promise<Item[]> {
    const { data } = await createServiceClient()
      .from("items").select("*").eq("user_id", userId).eq("archival_status", status)
      .order(orderCol, { ascending: asc });
    return (data as Item[]) ?? [];
  }

  // ---- users ------------------------------------------------------------

  it("getUserId matches HTTP", async () => {
    const { data } = await createServiceClient().from("users").select("id").eq("google_id", GOOGLE_ID).single();
    expect(await getUserId(GOOGLE_ID)).toBe((data as { id: string }).id);
    expect(await getUserId(`missing-${suffix}`)).toBeNull();
  });

  it("getUserProfile matches HTTP", async () => {
    const { data } = await createServiceClient()
      .from("users").select("id, google_id, email, name, avatar_url, tts_voice, tts_model").eq("google_id", GOOGLE_ID).maybeSingle();
    expect(normalize(await getUserProfile(GOOGLE_ID))).toEqual(normalize(data));
    expect(await getUserProfile(`missing-${suffix}`)).toBeNull();
  });

  // ---- items ------------------------------------------------------------

  it("getItems matches HTTP (active, position asc)", async () => {
    expect(normalize(await getItems(GOOGLE_ID))).toEqual(normalize(await httpItems("active", "position", true)));
    expect(await getItems(`missing-${suffix}`)).toEqual([]);
  });

  it("getArchivedItems matches HTTP (archived, updated_at desc)", async () => {
    expect(normalize(await getArchivedItems(GOOGLE_ID))).toEqual(normalize(await httpItems("archived", "updated_at", false)));
  });

  it("getTopPosition matches HTTP (min position - 1)", async () => {
    const { data } = await createServiceClient()
      .from("items").select("position").eq("user_id", userId).order("position", { ascending: true }).limit(1).single();
    expect(await getTopPosition(GOOGLE_ID)).toBe((data as { position: number }).position - 1);
  });

  // ---- snippets ---------------------------------------------------------

  it("getSnippets matches HTTP (active, position asc)", async () => {
    const { data } = await createServiceClient()
      .from("snippets").select("*").eq("user_id", userId).eq("archival_status", "active").order("position", { ascending: true });
    expect(normalize(await getSnippets(GOOGLE_ID))).toEqual(normalize(data));
  });

  it("getArchivedSnippets matches HTTP (archived, updated_at desc)", async () => {
    const { data } = await createServiceClient()
      .from("snippets").select("*").eq("user_id", userId).eq("archival_status", "archived").order("updated_at", { ascending: false });
    expect(normalize(await getArchivedSnippets(GOOGLE_ID))).toEqual(normalize(data));
  });

  it("getSnippet matches HTTP (by id, non-deleted, owner-scoped, no owner field)", async () => {
    const active = await getSnippets(GOOGLE_ID);
    const target = active[0];
    const { data } = await createServiceClient()
      .from("snippets").select("*").eq("id", target.id).neq("archival_status", "deleted").maybeSingle();
    expect(normalize(await getSnippet(GOOGLE_ID, target.id))).toEqual(normalize(data));
    // Wrong owner => null.
    expect(await getSnippet(`missing-${suffix}`, target.id)).toBeNull();
  });

  it("getTopSnippetPosition matches HTTP (min position - 1)", async () => {
    const { data } = await createServiceClient()
      .from("snippets").select("position").eq("user_id", userId).order("position", { ascending: true }).limit(1).single();
    expect(await getTopSnippetPosition(GOOGLE_ID)).toBe((data as { position: number }).position - 1);
  });

  // ---- shares -----------------------------------------------------------

  it("getReceivedShares matches HTTP (received, created_at desc)", async () => {
    const { data } = await createServiceClient()
      .from("shares").select("*").eq("recipient_user_id", userId).eq("status", "received").order("created_at", { ascending: false });
    expect(normalize(await getReceivedShares(GOOGLE_ID))).toEqual(normalize(data));
  });

  it("lookupRecipient resolves known vs unknown email", async () => {
    const known = await lookupRecipient(KNOWN_RECIPIENT_EMAIL);
    expect(known.exists).toBe(true);
    expect(known.name).toBe(KNOWN_RECIPIENT_NAME);
    expect((await lookupRecipient(UNKNOWN_RECIPIENT_EMAIL)).exists).toBe(false);
  });

  it("getRecentRecipients returns distinct recipients newest-first with account join", async () => {
    const recents = await getRecentRecipients(GOOGLE_ID);
    const emails = recents.map((r) => r.email);
    expect(emails).toContain(KNOWN_RECIPIENT_EMAIL);
    expect(emails).toContain(UNKNOWN_RECIPIENT_EMAIL);
    // No duplicates.
    expect(new Set(emails).size).toBe(emails.length);
    // The known recipient carries their account name; the unknown one is null.
    expect(recents.find((r) => r.email === KNOWN_RECIPIENT_EMAIL)?.name).toBe(KNOWN_RECIPIENT_NAME);
    expect(recents.find((r) => r.email === UNKNOWN_RECIPIENT_EMAIL)?.name).toBeNull();
  });

  // ---- push -------------------------------------------------------------

  it("getPushSubscriptionsByUserId matches HTTP", async () => {
    const { data } = await createServiceClient()
      .from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", userId);
    expect(normalize(await getPushSubscriptionsByUserId(userId))).toEqual(normalize(data));
  });

  // ---- write -> read round-trips ---------------------------------------

  it("createItem returns the inserted row and it reads back identically", async () => {
    const created = await createItem(GOOGLE_ID, {
      type: "link", title: "Created", url: "https://created.test",
      cover_url: null, excerpt: null, content_html: null,
      position: 0, is_read: false, archival_status: "active",
    });
    const { data } = await createServiceClient().from("items").select("*").eq("id", created.id).single();
    expect(normalize(created)).toEqual(normalize(data));
    // Cleanup this extra row so other assertions' counts stay stable isn't needed
    // (it's active at position 0 → top), but remove it to avoid drift.
    await createServiceClient().from("items").delete().eq("id", created.id);
  });

  it("updateItem persists a patch (read back via HTTP)", async () => {
    const items = await getItems(GOOGLE_ID);
    const target = items.find((i) => i.title === "Active A")!;
    await updateItem(GOOGLE_ID, target.id, { title: "Active A renamed", is_read: true });
    const { data } = await createServiceClient().from("items").select("title, is_read").eq("id", target.id).single();
    expect(data).toMatchObject({ title: "Active A renamed", is_read: true });
  });

  it("createSnippet lands at top and reads back via HTTP", async () => {
    const created = await createSnippet(GOOGLE_ID, { title: "New Snip", body_markdown: "new body" });
    const { data } = await createServiceClient().from("snippets").select("*").eq("id", created.id).single();
    expect(normalize(created)).toEqual(normalize(data));
    await createServiceClient().from("snippets").delete().eq("id", created.id);
  });

  it("provisionUser upserts (insert then update) by google_id", async () => {
    const g = `prov-${suffix}`;
    expect(await provisionUser({ googleId: g, email: `${g}@test.com`, name: "First", image: null })).toBe(true);
    const { data: first } = await createServiceClient().from("users").select("name").eq("google_id", g).single();
    expect(first).toMatchObject({ name: "First" });
    expect(await provisionUser({ googleId: g, email: `${g}@test.com`, name: "Second", image: "https://i" })).toBe(true);
    const { data: second } = await createServiceClient().from("users").select("name, avatar_url").eq("google_id", g).single();
    expect(second).toMatchObject({ name: "Second", avatar_url: "https://i" });
    await createServiceClient().from("users").delete().eq("google_id", g);
  });

  it("savePushSubscription upserts on endpoint (re-point to same user)", async () => {
    const endpoint = `https://push.test/upsert-${suffix}`;
    await savePushSubscription(GOOGLE_ID, { endpoint, keys: { p256dh: "p1", auth: "a1" } });
    await savePushSubscription(GOOGLE_ID, { endpoint, keys: { p256dh: "p2", auth: "a2" } });
    const { data } = await createServiceClient().from("push_subscriptions").select("p256dh, auth").eq("endpoint", endpoint);
    expect((data as unknown[]).length).toBe(1);
    expect((data as { p256dh: string }[])[0]).toMatchObject({ p256dh: "p2", auth: "a2" });
  });

  it("applySubscriptionPatch ignores an out-of-order (older) Stripe event", async () => {
    const customerId = `cus_parity_${suffix}`;
    await setStripeCustomerId(GOOGLE_ID, customerId);
    const patch = (status: "regular" | "unsubscribed") => ({
      payment_status: status as never,
      trial_ends_at: null,
      stripe_subscription_id: `sub_${suffix}`,
      stripe_customer_id: customerId,
      cancel_at_period_end: false,
      period_ends_at: null,
    });

    // T=1000: a subscription.updated → regular (paying) lands.
    const newer = await applySubscriptionPatch(patch("regular"), 1000);
    expect(newer?.applied).toBe(true);

    // T=500: a REDELIVERED older subscription.deleted → unsubscribed arrives
    // late. It must be ignored, NOT overwrite the paying state.
    const stale = await applySubscriptionPatch(patch("unsubscribed"), 500);
    expect(stale?.applied).toBe(false);
    const { data: afterStale } = await createServiceClient()
      .from("users").select("payment_status").eq("google_id", GOOGLE_ID).single();
    expect((afterStale as { payment_status: string }).payment_status).toBe("regular");

    // T=1500: a genuinely newer event applies normally.
    const newest = await applySubscriptionPatch(patch("unsubscribed"), 1500);
    expect(newest?.applied).toBe(true);
    const { data: afterNewest } = await createServiceClient()
      .from("users").select("payment_status").eq("google_id", GOOGLE_ID).single();
    expect((afterNewest as { payment_status: string }).payment_status).toBe("unsubscribed");
  });

  it("consumeDraft reads then deletes the draft (verified via direct pg)", async () => {
    const id = await createDraft(GOOGLE_ID, { title: "D", body_markdown: "draft body", raw_html: null, source_url: null });
    const consumed = await consumeDraft(GOOGLE_ID, id);
    expect(consumed?.body_markdown).toBe("draft body");
    // Direct-PG cross-check: the row is gone.
    const gone = await queryOne<{ id: string }>("select id from snippet_drafts where id = $1", [id]);
    expect(gone).toBeNull();
  });

  // A direct sanity check that the pg seam itself round-trips against the same DB.
  it("pg seam reaches the same database as supabase-js", async () => {
    const viaPg = await query<{ id: string; google_id: string }>(
      "select id, google_id from users where google_id = $1",
      [GOOGLE_ID]
    );
    expect(viaPg).toHaveLength(1);
    expect(viaPg[0].id).toBe(userId);
  });
});
