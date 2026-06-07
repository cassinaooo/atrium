import { test as base } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// Data-independent test fixtures (shared).
//
// THE PROBLEM: most UI specs today `DELETE WHERE user_id = test-user` then seed a
// fixed set and assert on global counts. That makes them mutually exclusive — two
// running at once wipe each other's rows — which is why `playwright.config` forces
// `workers: 1` in CI. The suite is I/O-bound, so single-worker is the main thing
// keeping it from finishing in well under a minute.
//
// THE PATTERN: every test stamps a UNIQUE TAG into the rows it creates (title/url),
// scopes all of its reads/assertions/cleanup to that tag, and NEVER deletes all of
// the user's rows. Then any number of tests can share one DB + one `test-user`
// concurrently without colliding, and `workers` can be cranked up.
//
// HOW TO CONVERT A SPEC:
//   import { test, expect } from "./_fixtures";          // not "@playwright/test"
//   test("…", async ({ page, tag }) => {
//     const uid = await testUserId();
//     const title = `My item ${tag}`;                    // tag the data
//     await supaInsert("items", [{ user_id: uid, type: "link", title, url: `https://x/${tag}`, position: 1 }]);
//     await page.goto("/");
//     await expect(page.getByText(title)).toBeVisible();  // scope by the tag, NOT a count
//     // no delete-all; the `tag` fixture removes only this test's rows in teardown.
//   });
// Drop `test.describe.configure({ mode: "serial" })` and any beforeAll/beforeEach
// reseed that existed only to manage shared state.
// ─────────────────────────────────────────────────────────────────────────────

// Load .env.test so the test process can reach the local Supabase REST API.
(() => {
  const envPath = path.resolve(process.cwd(), ".env.test");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
})();

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

type Row = Record<string, unknown>;
function headers() {
  return { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };
}

export async function supaGet<T = Row>(table: string, qs: string): Promise<T[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { headers: headers() });
  return r.json() as Promise<T[]>;
}

export async function supaInsert<T = Row>(table: string, rows: Row[]): Promise<T[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...headers(), Prefer: "return=representation" },
    body: JSON.stringify(rows),
  });
  return r.json() as Promise<T[]>;
}

export async function supaDelete(table: string, qs: string): Promise<void> {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers: headers() });
}

// The DISABLE_AUTH stub user — resolved once and memoized.
let _uid: string | undefined;
export async function testUserId(): Promise<string> {
  if (_uid) return _uid;
  const rows = await supaGet<{ id: string }>("users", "google_id=eq.test-user&select=id");
  if (!rows?.[0]?.id) {
    throw new Error(
      "test-user not found — run: supabase db query \"INSERT INTO users (google_id, email, name) VALUES ('test-user','test@test.com','Test') ON CONFLICT (google_id) DO NOTHING\" --local"
    );
  }
  return (_uid = rows[0].id);
}

// A unique, human-readable tag per test: worker index + a slug of the title + a
// random suffix. Embed it in every row a test creates so reads/cleanup can scope
// to exactly that test's data.
export function uniqueTag(workerIndex: number, title: string): string {
  const slug = title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 24).toLowerCase();
  const rand =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `w${workerIndex}-${slug}-${rand}`;
}

// Playwright `test` with a per-test `tag` fixture that auto-cleans the items/
// snippets this test created (matched by the tag substring), so the shared DB
// doesn't accumulate cruft. Cleanup is best-effort and scoped — it never touches
// another test's rows. (Tables with no `title`, e.g. shares, are cleaned in-spec.)
export const test = base.extend<{ tag: string }>({
  tag: async ({}, provide, testInfo) => {
    const tag = uniqueTag(testInfo.workerIndex, testInfo.title);
    await provide(tag);
    try {
      const uid = await testUserId();
      await supaDelete("items", `user_id=eq.${uid}&title=like.*${tag}*`);
      await supaDelete("snippets", `user_id=eq.${uid}&title=like.*${tag}*`);
    } catch {
      /* best-effort cleanup; unique tags keep leftovers harmless anyway */
    }
  },
});

export { expect } from "@playwright/test";
