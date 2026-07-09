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
// See docs/mcp-connector.md §7 and src/mcpauth.ts.

import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ route?: string[] }> };

async function dispatch(
  method: "GET" | "POST" | "OPTIONS",
  req: NextRequest,
  ctx: RouteCtx
): Promise<Response> {
  const { handlers } = await import("@/mcpauth");
  return handlers[method](req, ctx);
}

export const GET = (req: NextRequest, ctx: RouteCtx) => dispatch("GET", req, ctx);
export const POST = (req: NextRequest, ctx: RouteCtx) => dispatch("POST", req, ctx);
export const OPTIONS = (req: NextRequest, ctx: RouteCtx) =>
  dispatch("OPTIONS", req, ctx);
