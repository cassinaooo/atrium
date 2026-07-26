// Connector connection state, for the Settings panel. An OAuth grant stores rows
// in oauth_token keyed by `user_id` (= the Atrium google_id captured at authorize
// time), so "is this user connected?" and "disconnect" are simple queries over
// that table. Disconnect revokes every grant (the owner's "one active connection"
// intent — we don't distinguish per-client here).

import { queryOne, execute } from "@/lib/pg";

export interface McpConnectionStatus {
  connected: boolean;
  clientCount: number;
  lastConnectedAt: string | null;
}

export async function getMcpConnectionStatus(
  googleId: string
): Promise<McpConnectionStatus> {
  const row = await queryOne<{ n: number; last: string | null }>(
    `select count(*)::int as n, max(created_at) as last
       from oauth_token
      where user_id = $1 and access_token_expires_at > now()`,
    [googleId]
  );
  const n = row ? Number(row.n) : 0;
  return { connected: n > 0, clientCount: n, lastConnectedAt: row?.last ?? null };
}

// Is a derived import token (minted at `iatMs`) still backed by the SAME
// connection generation it was minted from? Requires (a) a currently-live grant
// and (b) that the connection's earliest grant predates the token — so a
// disconnect (which deletes every oauth_token row) followed by a reconnect
// (whose fresh rows all postdate `iatMs`) durably invalidates the token instead
// of reviving it. A null `iatMs` (legacy token) falls back to the live-grant
// check alone.
export async function isImportConnectionLive(
  googleId: string,
  iatMs: number | null
): Promise<boolean> {
  const row = await queryOne<{ live: boolean; earliest: string | null }>(
    `select
       exists(select 1 from oauth_token
               where user_id = $1 and access_token_expires_at > now()) as live,
       (select min(created_at) from oauth_token where user_id = $1) as earliest`,
    [googleId]
  );
  if (!row || !row.live) return false;
  if (iatMs === null) return true;
  if (!row.earliest) return false;
  return Date.parse(row.earliest) <= iatMs;
}

// Delete every token + pending code for the user → disconnects all clients.
export async function revokeMcpConnections(googleId: string): Promise<number> {
  await execute(`delete from oauth_authorization_code where user_id = $1`, [
    googleId,
  ]);
  return execute(`delete from oauth_token where user_id = $1`, [googleId]);
}
