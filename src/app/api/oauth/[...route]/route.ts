// OAuth 2.1 authorization-server endpoints for the MCP connector.
//
// This catch-all mounts every AS endpoint @mcpauth/auth serves — the discovery
// documents (`.well-known/oauth-authorization-server`,
// `.well-known/oauth-protected-resource`), Dynamic Client Registration
// (`/register`), `/authorize`, `/token`, and `/revoke`. The dynamic segment MUST
// be named `[...route]` (the library reads `context.params.route`). Externally
// these live under /app/api/oauth/* (basePath); routing is basePath-independent.
//
// @mcpauth/auth throws at MODULE LOAD if the signing secret (MCP_AUTH_SECRET, see
// src/lib/mcpauth-env.ts) is unset in production. Import it LAZILY, inside each
// handler, so a build without the secret wired yet doesn't fail "collect page data"
// for the whole app — the connector just errors at request time until it's set.
//
// DISCOVERY FIX: the library builds the discovery documents' *endpoint* URLs from
// issuerUrl+issuerPath (correct — they point at /app/api/oauth/*), but derives the
// `issuer` and the protected-resource `authorization_servers` from issuerUrl ALONE
// (e.g. https://atriumreader.com), so a spec-compliant client (Claude) fetches AS
// metadata at `<issuer>/.well-known/oauth-authorization-server` = the APEX, where
// nothing is mounted, and registration fails ("Couldn't register…"). We rewrite
// those two fields to the real AS base (issuerUrl+issuerPath) so discovery lands
// where the endpoints actually live. Endpoints are already correct and untouched.
//
// See docs/mcp-connector.md §7 and src/mcpauth.ts.

import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ route?: string[] }> };

const AS_META = ".well-known/oauth-authorization-server";
const PR_META = ".well-known/oauth-protected-resource";

async function dispatch(
  method: "GET" | "POST" | "OPTIONS",
  req: NextRequest,
  ctx: RouteCtx
): Promise<Response> {
  const { handlers, mcpAuthConfig } = await import("@/mcpauth");
  const res = await handlers[method](req, ctx);

  // Only GET discovery documents need patching; everything else passes through.
  if (method !== "GET" || !res.ok) return res;
  const { route } = await ctx.params;
  const path = (route ?? []).join("/");
  if (path !== AS_META && path !== PR_META) return res;

  const origin = String(mcpAuthConfig.issuerUrl).replace(/\/$/, "");
  const asBase = `${origin}${mcpAuthConfig.issuerPath}`; // https://host/app/api/oauth

  let doc: Record<string, unknown>;
  try {
    doc = await res.json();
  } catch {
    return res; // not JSON (shouldn't happen) — leave it be
  }

  if (path === AS_META) {
    // The authorization server identifier must equal the base clients derive the
    // metadata URL from; endpoints inside stay as the library built them.
    doc.issuer = asBase;
  } else {
    // Protected-resource metadata: point clients at the AS where it's mounted, and
    // at the canonical MCP resource URL.
    doc.authorization_servers = [asBase];
    doc.resource = `${origin}/app/api/mcp/mcp`;
  }

  const headers = new Headers(res.headers);
  headers.delete("content-length"); // body length changed
  return new Response(JSON.stringify(doc), { status: res.status, headers });
}

export const GET = (req: NextRequest, ctx: RouteCtx) => dispatch("GET", req, ctx);
export const POST = (req: NextRequest, ctx: RouteCtx) => dispatch("POST", req, ctx);
export const OPTIONS = (req: NextRequest, ctx: RouteCtx) =>
  dispatch("OPTIONS", req, ctx);
