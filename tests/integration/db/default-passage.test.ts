// Real-DB tests for the onboarding default passage seeded on first sign-in.
//
// provisionUser() seeds DEFAULT_PASSAGE into a brand-new user's Collection, and
// ONLY on their first sign-in (the INSERT branch of the user upsert) — so a
// returning login never duplicates it, and a user who deletes it never has it
// re-added.
//
// Needs a real local stack (DATABASE_URL from .env.test); like parity.test.ts it
// lives in tests/integration/db/ so the no-services CI `checks` job skips it, and
// it self-skips when no DB is wired. Run with `npm run test:db`.
import { describe, it, expect, afterEach } from "vitest";
import { config as loadEnv } from "dotenv";
import { WebSocket } from "undici";

loadEnv({ path: ".env.test", override: true });
(globalThis as unknown as { WebSocket?: unknown }).WebSocket ??= WebSocket;

import { query, execute } from "@/lib/pg";
import { provisionUser } from "@/lib/provision-user";
import { getSnippets, deleteSnippet, createSnippet } from "@/lib/snippets-db";
import { DEFAULT_PASSAGE } from "@/lib/default-passage";

const DB_URL = process.env.DATABASE_URL ?? "";
const HAS_DB = /^postgres(ql)?:\/\//.test(DB_URL) && !DB_URL.includes("placeholder");
const d = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  console.warn("[db/default-passage] DATABASE_URL not wired — skipping default-passage tests");
}

// Unique per test run so parallel/repeat runs never collide on google_id.
const suffix = `${process.pid}-${Date.now()}`;

d("default passage seeding (provisionUser)", () => {
  const created: string[] = [];

  afterEach(async () => {
    for (const g of created.splice(0)) {
      await execute(`delete from users where google_id = $1`, [g]);
    }
  });

  async function newUser(tag: string) {
    const g = `seed-${tag}-${suffix}`;
    created.push(g);
    return g;
  }

  it("seeds the default passage for a brand-new user", async () => {
    const g = await newUser("new");
    expect(await provisionUser({ googleId: g, email: `${g}@test.com`, name: "New", image: null })).toBe(true);

    const snippets = await getSnippets(g);
    expect(snippets).toHaveLength(1);
    expect(snippets[0].title).toBe(DEFAULT_PASSAGE.title);
    expect(snippets[0].body_markdown).toBe(DEFAULT_PASSAGE.body_markdown);
    expect(snippets[0].archival_status).toBe("active");
    // The seed marks the row as the SAMPLE passage — what the sample-listening
    // conversion funnel keys on (snippets.origin, default 'user').
    expect(snippets[0].origin).toBe("sample");
  });

  it("defaults origin to 'user' for ordinary snippets", async () => {
    const g = await newUser("origin-default");
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "New", image: null });
    const own = await createSnippet(g, { title: "Mine", body_markdown: "my own words" });
    expect(own.origin).toBe("user");
  });

  it("does not duplicate the passage on a returning sign-in", async () => {
    const g = await newUser("returning");
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "First", image: null });
    // Second sign-in hits the UPDATE branch (not INSERT) — no re-seed.
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "Second", image: "https://i" });

    const snippets = await getSnippets(g);
    expect(snippets).toHaveLength(1);
  });

  it("does not re-add the passage after the user deletes it", async () => {
    const g = await newUser("deleted");
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "First", image: null });

    const [seeded] = await getSnippets(g);
    await deleteSnippet(g, seeded.id);
    expect(await getSnippets(g)).toHaveLength(0);

    // A later sign-in must NOT bring it back.
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "Again", image: null });
    expect(await getSnippets(g)).toHaveLength(0);
  });

  it("keeps the seeded row scoped to the new user (no cross-seed on existing accounts)", async () => {
    const existing = await newUser("existing");
    // First sign-in seeds one passage.
    await provisionUser({ googleId: existing, email: `${existing}@test.com`, name: "Existing", image: null });
    expect(await getSnippets(existing)).toHaveLength(1);

    // A different brand-new user signs in; the existing user's list is untouched.
    const other = await newUser("other");
    await provisionUser({ googleId: other, email: `${other}@test.com`, name: "Other", image: null });

    expect(await getSnippets(existing)).toHaveLength(1);
    expect(await getSnippets(other)).toHaveLength(1);
  });

  it("does not seed a passage row that carries the sanity-cross-check google_id shape", async () => {
    // Guard the xmax detection itself: a fresh insert reports inserted=true.
    const g = await newUser("xmax");
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "X", image: null });
    const rows = await query<{ n: string }>(
      `select count(*)::text as n from snippets s
         join users u on u.id = s.user_id
        where u.google_id = $1`,
      [g]
    );
    expect(rows[0].n).toBe("1");
  });
});
