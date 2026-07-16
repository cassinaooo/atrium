// Server side of attribution capture (see src/lib/attribution.ts for the pure
// half and src/proxy.ts for the cookie writer). Reads the atrium_attr cookie in
// the sign-in flow and persists it at FIRST sign-in only:
//   utm_*            → users.utm_*
//   ref              → users.signup_ref_code + resolved users.referred_by_id
//   code             → users.promo_code_used + (if the promo is live) users.
//                      signup_promo_id, trial_duration_days, demo_duration_days,
//                      and an atomic promos.redeemed_count increment
// Existing users are never retro-attributed — a late touch only emits a
// PostHog event. Everything here is best-effort: attribution must NEVER block
// or fail a sign-in.
import { query, queryOne, execute } from "./pg";
import { parseAttribution, type Attribution } from "./attribution";
import { captureServer } from "./telemetry-server";
import { logger } from "./logger";

/**
 * Read + parse the attribution cookie in a request-scoped server context (the
 * NextAuth signIn callback runs inside the /api/auth/* route handler). Returns
 * null outside a request scope (e.g. tests driving @auth/core directly) —
 * next/headers is imported lazily so this module stays loadable anywhere.
 */
export async function readAttributionCookie(): Promise<Attribution | null> {
  try {
    const { cookies } = await import("next/headers");
    const store = await cookies();
    return parseAttribution(store.get("atrium_attr")?.value);
  } catch {
    return null;
  }
}

interface PromoRow {
  id: string;
  trial_duration_days: number;
  demo_duration_days: number | null;
}

/**
 * Persist attribution onto a BRAND-NEW user's row. Caller guarantees the user
 * was just INSERTed (provisionUser's xmax=0 branch), so plain UPDATEs are safe
 * and idempotence concerns don't apply.
 */
export async function applySignupAttribution(
  googleId: string,
  attr: Attribution
): Promise<void> {
  // 1) The always-persisted facts: utm params + the raw ref/code strings (the
  //    attempt is recorded even when a code turns out dead — invaluable when a
  //    marketing link misfires).
  await execute(
    `update users set
       utm_source = $2, utm_medium = $3, utm_campaign = $4, utm_term = $5,
       utm_content = $6, signup_ref_code = $7, promo_code_used = $8,
       attributed_at = now()
     where google_id = $1`,
    [
      googleId,
      attr.utm_source ?? null,
      attr.utm_medium ?? null,
      attr.utm_campaign ?? null,
      attr.utm_term ?? null,
      attr.utm_content ?? null,
      attr.ref ?? null,
      attr.code ?? null,
    ]
  );

  // 2) ref → referred_by_id (codes are stored lowercase; match caller casing
  //    loosely). A dead ref just leaves referred_by_id null.
  let referred = false;
  if (attr.ref) {
    const rows = await query(
      `update users u set referred_by_id = rc.user_id
         from referral_codes rc
        where u.google_id = $1 and rc.code = lower($2) and not rc.disabled
        returning rc.user_id`,
      [googleId, attr.ref]
    );
    referred = rows.length > 0;
  }

  // 3) code → promo. The redemption increment IS the liveness gate: the UPDATE
  //    only matches a non-disabled, non-expired, under-cap promo whose code is
  //    live, and it's atomic — two concurrent signups can't oversubscribe the
  //    last slot.
  let promo: PromoRow | null = null;
  if (attr.code) {
    promo = await queryOne<PromoRow>(
      `update promos p set redeemed_count = p.redeemed_count + 1, updated_at = now()
         from promo_codes pc
        where pc.promo_id = p.id
          and pc.code = lower($1) and not pc.disabled
          and not p.disabled
          and (p.expires_at is null or p.expires_at > now())
          and (p.max_redemptions is null or p.redeemed_count < p.max_redemptions)
        returning p.id, p.trial_duration_days, p.demo_duration_days`,
      [attr.code]
    );
    if (promo) {
      await execute(
        `update users set
           signup_promo_id = $2,
           trial_duration_days = $3,
           demo_duration_days = $4
         where google_id = $1`,
        [googleId, promo.id, promo.trial_duration_days, promo.demo_duration_days]
      );
    }
  }

  logger.info("attribution.signup", {
    utm_source: attr.utm_source ?? null,
    ref: attr.ref ?? null,
    code: attr.code ?? null,
    referred: String(referred),
    promo_applied: String(promo !== null),
  });

  // PostHog: the signup attribution as person props + an event, keyed on the
  // same distinct id the client identifies with (google_id — see auth.config's
  // session callback). Best-effort like every capture.
  await captureServer(
    googleId,
    "user.attributed",
    {
      utm_source: attr.utm_source ?? null,
      utm_medium: attr.utm_medium ?? null,
      utm_campaign: attr.utm_campaign ?? null,
      ref_code: attr.ref ?? null,
      promo_code: attr.code ?? null,
      referred,
      promo_applied: promo !== null,
      landing_path: attr.landing_path ?? null,
    },
    // Person props: make acquisition-source cohorts one click in PostHog.
    {
      utm_source: attr.utm_source ?? null,
      utm_medium: attr.utm_medium ?? null,
      utm_campaign: attr.utm_campaign ?? null,
      signup_ref_code: attr.ref ?? null,
      signup_promo_code: attr.code ?? null,
    }
  );
}

/**
 * A returning (existing) user arrived through an attributed link: log the touch
 * for analytics, change nothing on the row (signup-only persistence, v1).
 */
export async function touchAttribution(googleId: string, attr: Attribution): Promise<void> {
  await captureServer(googleId, "attribution.touch", {
    utm_source: attr.utm_source ?? null,
    ref_code: attr.ref ?? null,
    promo_code: attr.code ?? null,
    landing_path: attr.landing_path ?? null,
  });
}
