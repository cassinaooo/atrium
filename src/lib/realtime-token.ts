import { SignJWT } from "jose";

// Server-only: mint a short-lived Supabase-compatible JWT so the BROWSER's Realtime
// connection can satisfy the owner-scoped RLS on `alignment_ready` and actually
// receive the streaming per-sentence rows. The app authenticates with NextAuth (no
// Supabase Auth), so without this the browser's anon connection can't pass RLS and
// the incremental `alignment_ready` deltas never arrive — the client falls back to
// the bounded poll. This token closes that gap; the poll stays as the reliable floor.
//
// The token carries `google_id` (what the RLS policy reads) + `role: authenticated`,
// signed HS256 with the project's JWT secret. Returns null when no secret is
// configured (feature off / not bootstrapped) so the caller degrades gracefully —
// same operator-gated posture as the VAPID keys / aligner URL.

export async function mintRealtimeToken(
  googleId: string,
  opts: { ttlSeconds?: number; nowSeconds?: number } = {}
): Promise<string | null> {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret || !secret.trim()) return null;

  const iat = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const exp = iat + (opts.ttlSeconds ?? 3600);
  const key = new TextEncoder().encode(secret);

  // `aud: "authenticated"` + the authenticated role mirror a real Supabase user JWT —
  // Supabase token verification (incl. Realtime) commonly requires the audience claim,
  // so a token without it can be rejected even when the signature/secret are correct.
  return new SignJWT({ role: "authenticated", aud: "authenticated", google_id: googleId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(googleId)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .sign(key);
}
