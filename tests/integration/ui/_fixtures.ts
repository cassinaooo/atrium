import { test as base } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// Per-worker data isolation for PARALLEL Playwright.
//
// THE PROBLEM: most UI specs `DELETE WHERE user_id = test-user`, seed a fixed set,
// then assert on global state (counts, empty-state, full-list order). Sharing ONE
// `test-user` across parallel workers makes those mutually exclusive — two running
// at once wipe each other's rows — which is why the suite was pinned to `workers: 1`.
//
// THE FIX: give every Playwright WORKER its own DB user. `supabase/seed.sql` seeds
// `test-user-w0 … test-user-w15`; the `context` fixture below sets a `test-worker`
// cookie (`w<workerIndex>`) so the DISABLE_AUTH stub in `src/auth.ts` resolves the
// app to THAT worker's user (server-side, on every request). Each worker therefore
// has a private, isolated dataset — so delete-all, exact counts, empty-state and
// ordering assertions all stay valid, and `workers` can be cranked up.
//
// HOW TO CONVERT A SPEC:
//   import { test, expect, supaInsert, supaGet, supaDelete } from "./_fixtures";
//   test("…", async ({ page, uid }) => {              // `uid` = THIS worker's user id
//     await supaInsert("items", [{ user_id: uid, type: "link", title: "Alpha",
//                                  url: "https://x", position: 1 }]);
//     await page.goto("/app/");
//     await expect(page.getByText("Alpha")).toBeVisible();
//   });
// The `uid` fixture wipes the worker's user before AND after each test (tests within
// a worker run serially), so each test starts from a clean slate — no per-spec
// reseed/cleanup needed. Drop `test.describe.configure({ mode: "serial" })`, any
// beforeAll/beforeEach reseed, every local `DELETE WHERE user_id=…`, and any local
// SUPA_URL / headers / supa{Get,Insert,Delete} / userId helper (use the exports here).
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
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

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

export async function supaPatch<T = Row>(table: string, qs: string, patch: Row): Promise<T[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, {
    method: "PATCH",
    headers: { ...headers(), Prefer: "return=representation" },
    body: JSON.stringify(patch),
  });
  return r.json() as Promise<T[]>;
}

// Resolve (and memoize) the users.id for a given google_id. Used to map a worker's
// `test-user-w<N>` stub identity to the UUID that owns its rows.
const _uidCache = new Map<string, string>();
export async function userIdFor(googleId: string): Promise<string> {
  const cached = _uidCache.get(googleId);
  if (cached) return cached;
  const rows = await supaGet<{ id: string }>("users", `google_id=eq.${googleId}&select=id`);
  if (!rows?.[0]?.id) {
    throw new Error(
      `${googleId} not found — run \`supabase db reset\` (seed.sql seeds test-user + test-user-w0..w15).`
    );
  }
  const id = rows[0].id;
  _uidCache.set(googleId, id);
  return id;
}

export const workerGoogleId = (workerIndex: number) => `test-user-w${workerIndex}`;
export const workerUserId = (workerIndex: number) => userIdFor(workerGoogleId(workerIndex));

// Best-effort clean slate for a worker's isolated user. All these tables FK only to
// `users` (not each other), so the deletes are independent → fire them in parallel to
// keep fixture overhead off the critical path (the suite is CPU-bound; serial REST
// round-trips here were pure blocking latency).
export async function wipeUser(uid: string): Promise<void> {
  await Promise.all(
    [
      supaDelete("push_subscriptions", `user_id=eq.${uid}`),
      supaDelete("shares", `sender_user_id=eq.${uid}`),
      supaDelete("shares", `recipient_user_id=eq.${uid}`),
      supaDelete("snippet_drafts", `user_id=eq.${uid}`),
      supaDelete("snippets", `user_id=eq.${uid}`),
      supaDelete("items", `user_id=eq.${uid}`),
      // lists last-ish is fine: children FK with ON DELETE SET NULL, and these
      // deletes run in parallel anyway.
      supaDelete("lists", `user_id=eq.${uid}`),
    ].map((p) => p.catch(() => {}))
  );
}

// Playwright `test` with per-worker isolation:
//  • `context` carries the `test-worker` cookie so the app resolves this worker's user.
//  • `uid` is that worker's users.id, with a clean slate before and after each test.
// NB: use `parallelIndex`, NOT `workerIndex`. parallelIndex is bounded to
// [0, workers) and is reused when a worker is recycled after a failure;
// workerIndex grows unboundedly across restarts (→ test-user-w17 not found).
export const test = base.extend<{ uid: string }>({
  context: async ({ context }, provide, testInfo) => {
    await context.addCookies([
      { name: "test-worker", value: `w${testInfo.parallelIndex}`, url: BASE_URL },
    ]);
    await provide(context);
  },
  uid: async ({}, provide, testInfo) => {
    const id = await workerUserId(testInfo.parallelIndex);
    await wipeUser(id); // clean slate BEFORE each test is the guarantee; the next
    await provide(id);  // test's pre-wipe handles cleanup, so no post-wipe needed.
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Test pacing (opt-in, per describe/file — see src/lib/test-pace.ts).
//
// `pace(context)` sets the `test-pace=1` cookie BEFORE app JS runs, shrinking the
// SR lead-in beat (~1s of wall-clock before every playback start) to a 50ms stub.
// Pass `{ speed: 3 }` to ALSO preset the app's real playback-speed preference
// (localStorage `playback:speed`, validated against PLAYBACK_SPEEDS — 3 is the
// app's max), which the engine re-asserts on every clip load: use it in specs that
// wait on actual clip PROGRESS (resume marks, auto-advance) with the long fixture.
//
// DON'T pace: passage-sr (owner SR spec — the beat is the product), the playback
// speed-control describe (asserts the 1× default), or any spec asserting beat
// timing itself. Specs on the 0.5s silence fixture should skip `speed` — at 3×
// the clip ends in ~170ms and "wait until playing" polls start racing the end.
export async function pace(
  context: import("@playwright/test").BrowserContext,
  opts: { speed?: 1 | 1.25 | 1.5 | 2 | 3 } = {}
): Promise<void> {
  await context.addInitScript(
    ({ speed }) => {
      document.cookie = "test-pace=1;path=/";
      if (speed) localStorage.setItem("playback:speed", String(speed)); // matches setPlaybackSpeed's format
    },
    { speed: opts.speed ?? null }
  );
}

export { expect } from "@playwright/test";
