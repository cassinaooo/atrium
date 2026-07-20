import { queryOne } from "./pg";
import { claimPendingShares } from "./shares-db";
import { createSnippet } from "./snippets-db";
import { DEFAULT_PASSAGE } from "./default-passage";
import { logger } from "./logger";
import { applySignupAttribution, touchAttribution } from "./attribution-server";
import type { Attribution } from "./attribution";

export interface ProvisionUserInput {
  googleId: string;
  email: string;
  name?: string | null;
  image?: string | null;
}

// Called from the NextAuth signIn callback. Upserts the user row and then
// claims any shares that were queued for their email before they had an
// account ("Shared with me" pending -> received). Kept out of auth.ts so it
// can be unit-tested without pulling in NextAuth. Returns whether sign-in
// should proceed.
//
// `attribution` is the parsed atrium_attr cookie (utm_*/ref/code from the link
// that brought them here — see src/lib/attribution.ts). Persisted only on the
// INSERT branch: existing users are never retro-attributed, a late touch is
// merely logged to analytics.
export async function provisionUser(
  input: ProvisionUserInput,
  attribution?: Attribution | null
): Promise<boolean> {
  let isNewUser = false;
  try {
    // `xmax = 0` is true only for a freshly INSERTed row (an updated row carries
    // the id of the transaction that touched it) — so it distinguishes a
    // brand-new user's first sign-in from a returning login without a second
    // query. We seed the default passage only for the former.
    const row = await queryOne<{ inserted: boolean }>(
      `insert into users (google_id, email, name, avatar_url)
       values ($1, $2, $3, $4)
       on conflict (google_id) do update set
         email = excluded.email,
         name = excluded.name,
         avatar_url = excluded.avatar_url
       returning (xmax = 0) as inserted`,
      [input.googleId, input.email, input.name ?? null, input.image ?? null]
    );
    isNewUser = row?.inserted ?? false;
  } catch (error) {
    logger.error("auth.upsert_failed", { code: (error as { code?: string })?.code });
    return false;
  }

  // Seed the onboarding passage into a brand-new user's Collection so their
  // first home screen isn't blank. Only on first sign-in (the INSERT branch),
  // so a user who later deletes it never has it re-added. Best-effort: a seed
  // failure must never block sign-in.
  if (isNewUser) {
    try {
      await createSnippet(input.googleId, DEFAULT_PASSAGE);
    } catch (err) {
      logger.error("auth.seed_default_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Signup attribution (utm_*/ref/promo-code from the arriving link). New users
  // get it persisted; returning users only produce an analytics touch.
  // Best-effort: attribution must never block sign-in.
  if (attribution) {
    try {
      if (isNewUser) await applySignupAttribution(input.googleId, attribution);
      else await touchAttribution(input.googleId, attribution);
    } catch (err) {
      logger.error("auth.attribution_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Best-effort: a claim failure must never block sign-in.
  try {
    await claimPendingShares(input.googleId, input.email);
  } catch (err) {
    logger.error("auth.claim_failed", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return true;
}
