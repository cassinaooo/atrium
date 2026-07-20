// Real-DB tests for signup attribution: provisionUser() persists the attribution
// cookie's contents onto the NEW user's row — utm_*, the ref code (resolved to
// referred_by_id via referral_codes), and the promo code (resolved via
// promo_codes → promos, applying trial/demo duration overrides and counting the
// redemption). Existing users are never retro-attributed (signup-only).
//
// Needs a real local stack (DATABASE_URL from .env.test); lives in
// tests/integration/db/ so the no-services CI `checks` job skips it, and it
// self-skips when no DB is wired. Run with `npm run test:db`.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { config as loadEnv } from "dotenv";
import { WebSocket } from "undici";

loadEnv({ path: ".env.test", override: true });
(globalThis as unknown as { WebSocket?: unknown }).WebSocket ??= WebSocket;

import { queryOne, execute } from "@/lib/pg";
import { provisionUser } from "@/lib/provision-user";
import type { Attribution } from "@/lib/attribution";

const DB_URL = process.env.DATABASE_URL ?? "";
const HAS_DB = /^postgres(ql)?:\/\//.test(DB_URL) && !DB_URL.includes("placeholder");
const d = HAS_DB ? describe : describe.skip;
if (!HAS_DB) {
  console.warn("[db/signup-attribution] DATABASE_URL not wired — skipping");
}

const suffix = `${process.pid}-${Date.now()}`;

interface UserRow {
  id: string;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  signup_ref_code: string | null;
  referred_by_id: string | null;
  promo_code_used: string | null;
  signup_promo_id: string | null;
  attributed_at: string | null;
  trial_duration_days: number;
  demo_duration_days: number | null;
}

async function userRow(googleId: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    `select id, utm_source, utm_medium, utm_campaign, signup_ref_code, referred_by_id,
            promo_code_used, signup_promo_id, attributed_at, trial_duration_days,
            demo_duration_days
       from users where google_id = $1`,
    [googleId]
  );
}

d("signup attribution (provisionUser)", () => {
  const createdUsers: string[] = [];
  const createdPromos: string[] = [];

  let referrerId = "";
  const refCode = `ref-${suffix}`;

  beforeAll(async () => {
    const g = `attr-referrer-${suffix}`;
    createdUsers.push(g);
    await provisionUser({ googleId: g, email: `${g}@test.com`, name: "Referrer", image: null });
    referrerId = (await userRow(g))!.id;
    await execute(`insert into referral_codes (code, user_id) values ($1, $2)`, [refCode, referrerId]);
  });

  afterEach(async () => {
    for (const g of createdUsers.filter((x) => !x.includes("referrer"))) {
      await execute(`delete from users where google_id = $1`, [g]);
    }
    createdUsers.splice(0, createdUsers.length, `attr-referrer-${suffix}`);
  });

  afterAll(async () => {
    await execute(`delete from referral_codes where code = $1`, [refCode]);
    for (const p of createdPromos.splice(0)) {
      await execute(`delete from promos where id = $1`, [p]);
    }
    await execute(`delete from users where google_id = $1`, [`attr-referrer-${suffix}`]);
  });

  async function newUser(tag: string, attribution: Attribution | null) {
    const g = `attr-${tag}-${suffix}`;
    createdUsers.push(g);
    const ok = await provisionUser(
      { googleId: g, email: `${g}@test.com`, name: "T", image: null },
      attribution
    );
    expect(ok).toBe(true);
    return g;
  }

  async function makePromo(opts: {
    trial?: number;
    demo?: number | null;
    expiresAt?: string | null;
    maxRedemptions?: number | null;
    disabled?: boolean;
    codes: string[];
    codeDisabled?: boolean;
  }): Promise<string> {
    const row = await queryOne<{ id: string }>(
      `insert into promos (name, trial_duration_days, demo_duration_days, expires_at, max_redemptions, disabled)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        `promo-${suffix}`,
        opts.trial ?? 14,
        opts.demo ?? null,
        opts.expiresAt ?? null,
        opts.maxRedemptions ?? null,
        opts.disabled ?? false,
      ]
    );
    createdPromos.push(row!.id);
    for (const c of opts.codes) {
      await execute(`insert into promo_codes (code, promo_id, disabled) values ($1, $2, $3)`, [
        c,
        row!.id,
        opts.codeDisabled ?? false,
      ]);
    }
    return row!.id;
  }

  it("persists utm params and stamps attributed_at on a new user", async () => {
    const g = await newUser("utm", {
      utm_source: "ref",
      utm_medium: "social",
      utm_campaign: "launch",
    });
    const row = await userRow(g);
    expect(row).toMatchObject({
      utm_source: "ref",
      utm_medium: "social",
      utm_campaign: "launch",
    });
    expect(row!.attributed_at).toBeTruthy();
  });

  it("resolves ref → referred_by_id (case-insensitively) and stores the raw code", async () => {
    const g = await newUser("ref", { ref: refCode.toUpperCase() });
    const row = await userRow(g);
    expect(row!.referred_by_id).toBe(referrerId);
    expect(row!.signup_ref_code).toBe(refCode.toUpperCase());
  });

  it("stores an unknown ref code without a referrer", async () => {
    const g = await newUser("badref", { ref: `nope-${suffix}` });
    const row = await userRow(g);
    expect(row!.referred_by_id).toBeNull();
    expect(row!.signup_ref_code).toBe(`nope-${suffix}`);
  });

  it("applies a valid promo: durations, promo link, and redemption count", async () => {
    const code = `welcome-${suffix}`;
    const promoId = await makePromo({ trial: 30, demo: 30, codes: [code] });
    const g = await newUser("promo", { code: code.toUpperCase() });
    const row = await userRow(g);
    expect(row!.signup_promo_id).toBe(promoId);
    expect(row!.promo_code_used).toBe(code.toUpperCase());
    expect(row!.trial_duration_days).toBe(30);
    expect(row!.demo_duration_days).toBe(30);
    const promo = await queryOne<{ redeemed_count: number }>(
      `select redeemed_count from promos where id = $1`,
      [promoId]
    );
    expect(promo!.redeemed_count).toBe(1);
  });

  it("supports trial_duration_days = 0 (no trial: payment required immediately after demo)", async () => {
    const code = `notrial-${suffix}`;
    await makePromo({ trial: 0, codes: [code] });
    const g = await newUser("notrial", { code });
    const row = await userRow(g);
    expect(row!.trial_duration_days).toBe(0);
    expect(row!.demo_duration_days).toBeNull(); // promo had no demo override
  });

  it("records but does not apply a disabled / expired / capped promo code", async () => {
    const disabled = `dis-${suffix}`;
    await makePromo({ codes: [disabled], disabled: true });
    const expired = `exp-${suffix}`;
    await makePromo({ codes: [expired], expiresAt: "2020-01-01T00:00:00Z" });
    const capped = `cap-${suffix}`;
    const cappedId = await makePromo({ codes: [capped], maxRedemptions: 1 });
    await execute(`update promos set redeemed_count = 1 where id = $1`, [cappedId]);
    const codeOff = `coff-${suffix}`;
    await makePromo({ codes: [codeOff], codeDisabled: true });

    for (const [tag, code] of [
      ["d1", disabled],
      ["d2", expired],
      ["d3", capped],
      ["d4", codeOff],
    ] as const) {
      const g = await newUser(tag, { code });
      const row = await userRow(g);
      expect(row!.signup_promo_id).toBeNull();
      expect(row!.promo_code_used).toBe(code); // the attempt is recorded for debugging
      expect(row!.trial_duration_days).toBe(14); // untouched default
    }
  });

  it("never retro-attributes an existing user", async () => {
    const g = await newUser("existing", null);
    // Returning login with a (late) attribution cookie:
    const ok = await provisionUser(
      { googleId: g, email: `${g}@test.com`, name: "T", image: null },
      { utm_source: "late", code: `late-${suffix}` }
    );
    expect(ok).toBe(true);
    const row = await userRow(g);
    expect(row!.utm_source).toBeNull();
    expect(row!.promo_code_used).toBeNull();
    expect(row!.attributed_at).toBeNull();
  });

  it("attribution failure never blocks sign-in", async () => {
    // A ref value longer than any column cap or weird content must not throw.
    const g = await newUser("weird", { ref: "'; drop table users; --" });
    expect(await userRow(g)).toBeTruthy();
  });
});
