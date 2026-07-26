// Ephemeral bulk-import credential, DERIVED from the MCP OAuth connection.
//
// The begin_import_session MCP tool (which only runs on an authenticated MCP
// call) mints a short-lived sealed token; POST /api/agents/v1/import accepts it
// as a Bearer so an agent-side script can upload passage chunks directly —
// without the content ever passing through the model's context, and without
// the user managing tokens in Settings. The import endpoint additionally
// checks the token's connection GENERATION is still live (isImportConnectionLive,
// keyed on the token's iat), so disconnecting the connector durably revokes every
// derived token — even across a later reconnect within the token's TTL.
//
// Format: base64url(JSON payload) + "." + base64url(HMAC-SHA256). This is a
// sealed server-mint/server-verify credential — no third party ever parses it,
// so a compact HMAC envelope beats pulling in a JWT lib. Signed with the
// operator-provisioned MCP_AUTH_SECRET (no new secret to wire).

import { createHmac, timingSafeEqual } from "node:crypto";

// 30 minutes: long enough to split + upload a whole book in chunked requests,
// short enough that a token scraped from a conversation transcript is very
// likely dead. The insert-only scope bounds the damage inside the window.
export const IMPORT_TOKEN_TTL_MS = 30 * 60 * 1000;

const SCOPE = "import";

// Thrown for any verification failure (expired / tampered / malformed / wrong
// scope). Callers map it to a 401 — the message is safe to return.
export class ImportTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportTokenError";
  }
}

function secret(): string {
  const s = process.env.MCP_AUTH_SECRET;
  if (!s) throw new Error("MCP_AUTH_SECRET is not set — cannot mint/verify import tokens");
  return s;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function mintImportToken(googleId: string): {
  token: string;
  expiresAt: string;
} {
  const now = Date.now();
  const exp = now + IMPORT_TOKEN_TTL_MS;
  // `iat` binds the token to the connection generation live at mint time. The
  // import route rejects it if the user reconnected the connector after this
  // instant (a new grant → all oauth_token rows postdate iat), so a disconnect
  // durably kills outstanding tokens even across a later reconnect.
  const payload = Buffer.from(
    JSON.stringify({ sub: googleId, scope: SCOPE, iat: now, exp })
  ).toString("base64url");
  return {
    token: `${payload}.${sign(payload)}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyImportToken(token: string): { googleId: string; iat: number | null } {
  const parts = token.split(".");
  if (parts.length !== 2) throw new ImportTokenError("Malformed token");
  const [payload, sig] = parts;

  const expected = Buffer.from(sign(payload));
  const provided = Buffer.from(sig);
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    throw new ImportTokenError("Invalid token signature");
  }

  let claims: { sub?: unknown; scope?: unknown; iat?: unknown; exp?: unknown };
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  } catch {
    throw new ImportTokenError("Malformed token payload");
  }

  if (claims.scope !== SCOPE) throw new ImportTokenError("Wrong token scope");
  if (typeof claims.exp !== "number" || Date.now() >= claims.exp) {
    throw new ImportTokenError("Token expired — call begin_import_session again");
  }
  if (typeof claims.sub !== "string" || !claims.sub) {
    throw new ImportTokenError("Malformed token subject");
  }
  // `iat` is optional for backward-compat with tokens minted before it existed
  // (those fall back to the plain live-connection check). New tokens always
  // carry it, enabling durable revocation across a disconnect→reconnect.
  const iat = typeof claims.iat === "number" ? claims.iat : null;
  return { googleId: claims.sub, iat };
}
