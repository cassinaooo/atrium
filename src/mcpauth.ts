// MCP connector — OAuth 2.1 authorization server (delegated to @mcpauth/auth).
//
// See docs/mcp-connector.md §7. Our MCP route (src/app/api/agents/v1) is a thin
// RESOURCE server; this module is the AUTHORIZATION server the library runs for
// us — Dynamic Client Registration (RFC 7591), /authorize, /token, PKCE, and the
// discovery documents. We do NOT hand-roll any of that.
//
// The one seam we own is `authenticateUser`: it reads the EXISTING NextAuth
// (Google) session, so there is no second login and every OAuth grant is bound
// to a real Atrium user. The MCP tools therefore receive our own `google_id` as
// `session.user.id` — a direct key into createSnippet/saveLink.

// FIRST import: bridges MCP_AUTH_SECRET → the MCPAUTH_SECRET the library reads at
// module load. Must precede the @mcpauth/auth import below. Do not reorder.
import "@/lib/mcpauth-env";
import { types as pgTypes } from "pg";
import { McpAuth } from "@mcpauth/auth/adapters/next";
import { PostgresAdapter } from "@mcpauth/auth/stores/postgres";
import type { OAuthUser } from "@mcpauth/auth";
import type { NextRequest } from "next/server";
import { auth as nextAuth } from "@/auth";

// A connection string is "local" when it points at loopback — those stacks
// don't speak TLS (mirrors src/lib/pg.ts needsSsl).
function needsSsl(connectionString: string): boolean {
  return !/@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(connectionString);
}

// The @mcpauth/auth Postgres store spins its OWN pg Pool. src/lib/pg.ts installs
// a GLOBAL pg type parser that re-emits timestamps as ISO strings — which would
// make the library's `new Date() > expiresAt` expiry checks silently always-false
// (codes/tokens would never expire). Give THIS pool its own parser that returns
// real Dates for timestamp/timestamptz (OID 1114/1184); everything else falls
// through to pg's defaults (unmutated for non-timestamp types).
const TIMESTAMP_OIDS = new Set<number>([1114, 1184]);
const parseTimestampToDate = (raw: string | null): Date | null =>
  raw === null ? null : new Date(/[+-]\d\d(:?\d\d)?$|Z$/.test(raw) ? raw : `${raw}Z`);
const dateTypeParsers = {
  getTypeParser: ((oid: number, format?: unknown) =>
    TIMESTAMP_OIDS.has(oid)
      ? parseTimestampToDate
      : (pgTypes.getTypeParser as (o: number, f?: unknown) => unknown)(
          oid,
          format
        )) as typeof pgTypes.getTypeParser,
};

const DATABASE_URL = process.env.DATABASE_URL ?? "";

// The public origin the MCP client connects to. MUST match the domain the user
// is signed into (the NextAuth session cookie lives there), so pin it in prod
// via MCP_ISSUER_URL; fall back to the Vercel deploy URL, then localhost for dev.
const ISSUER_URL =
  process.env.MCP_ISSUER_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : undefined) ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined) ||
  "http://localhost:3000";

export const mcpAuthConfig = {
  adapter: PostgresAdapter({
    connectionString: DATABASE_URL,
    ssl: needsSsl(DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
    types: dateTypeParsers,
    max: Number(process.env.MCP_PG_POOL_MAX ?? 3),
  }),

  issuerUrl: ISSUER_URL,
  // Include Next's /app basePath: the route handler is basePath-independent
  // (it routes off the [...route] catch-all param), but the discovery documents
  // must advertise the EXTERNAL, browser-reachable paths.
  issuerPath: "/app/api/oauth",

  // Reuse the app's own login: every grant is bound to a signed-in Atrium user.
  authenticateUser: async (): Promise<OAuthUser | null> => {
    const session = await nextAuth();
    return session?.user?.id ? (session.user as OAuthUser) : null;
  },

  // Where to send an unauthenticated /authorize hit. MUST be an ABSOLUTE URL: the
  // library hands this straight to NextResponse.redirect(), which throws on a
  // relative path ("Please use only absolute URLs" → a 500 on /authorize). So
  // prepend the canonical origin (ISSUER_URL — the domain the user signs in on,
  // where the NextAuth cookie lives). The callbackUrl (the /authorize URL to
  // resume after login) is kept as a same-origin RELATIVE path; the login page
  // (src/app/login) honours it. NB: this path only runs for a signed-OUT visitor,
  // so DISABLE_AUTH (which stubs a session) masks it — validate signed-out.
  signInUrl: (_request: NextRequest, callbackUrl: string): string => {
    let target = callbackUrl;
    try {
      const u = new URL(callbackUrl);
      target = `${u.pathname}${u.search}`;
    } catch {
      // already relative
    }
    const origin = ISSUER_URL.replace(/\/$/, "");
    return `${origin}/app/login?callbackUrl=${encodeURIComponent(target)}`;
  },
};

export const { handlers, auth } = McpAuth(mcpAuthConfig);
