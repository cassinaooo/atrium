import { execute } from "./pg";
import { claimPendingShares } from "./shares-db";
import { logger } from "./logger";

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
export async function provisionUser(input: ProvisionUserInput): Promise<boolean> {
  try {
    await execute(
      `insert into users (google_id, email, name, avatar_url)
       values ($1, $2, $3, $4)
       on conflict (google_id) do update set
         email = excluded.email,
         name = excluded.name,
         avatar_url = excluded.avatar_url`,
      [input.googleId, input.email, input.name ?? null, input.image ?? null]
    );
  } catch (error) {
    logger.error("auth.upsert_failed", { code: (error as { code?: string })?.code });
    return false;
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
