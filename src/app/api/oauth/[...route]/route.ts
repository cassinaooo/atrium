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
// DISCOVERY FIX: an MCP client (Claude) resolves the authorization server from the
// AS *identifier* (the AS-metadata `issuer` / the protected-resource
// `authorization_servers`), then fetches its metadata at the RFC 8414 well-known
// URL derived from that identifier. For a path-bearing identifier like
// `…/app/api/oauth`, RFC 8414 uses HOST-INSERTION —
// `https://host/.well-known/oauth-authorization-server/app/api/oauth` — NOT the
// path-suffix location the library actually serves, so discovery 404s and
// registration fails ("Couldn't register…").
//
// So we advertise the APEX as the AS identifier (`issuer`/`authorization_servers`
// = origin, no path). That makes the identifier's RFC 8414 URL the canonical
// no-path `https://host/.well-known/oauth-authorization-server`. The app lives
// under basePath /app, so those apex well-known paths are mapped back to this
// route by a Vercel EDGE rewrite (vercel.json) — NOT a Next rewrite (rejected for
// out-of-basePath sources) or middleware (its matcher is basePath-prefixed to
// /app and can't see the apex). The AS *endpoints* inside the document stay at
// /app/api/oauth/* (absolute URLs the library already emits) and are untouched.
// `resource` is pinned to the exact MCP URL the user enters (Claude requires an
// EXACT match).
//
// PUBLIC-CLIENT FIX (DCR): MCP clients (Claude/ChatGPT/Gemini) are PUBLIC clients —
// they authenticate at /token with PKCE and send NO client_secret. But the library
// registers a client as CONFIDENTIAL unless the DCR request sets
// `token_endpoint_auth_method: "none"` (Claude sends `client_secret_post`), and then
// `getClient()` rejects the secretless /token call → `invalid_client: "Client not
// found."` So we force every DCR registration to PUBLIC (`none`) — the OAuth 2.1 /
// MCP-correct posture, and the only path that completes end-to-end. RFC 7591 §3.2.1
// lets the AS override the requested auth method; the client uses the returned
// metadata (`none`, no secret).
//
// See docs/mcp-connector.md §7, vercel.json, and src/mcpauth.ts.

import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ route?: string[] }> };

const AS_META = ".well-known/oauth-authorization-server";
const PR_META = ".well-known/oauth-protected-resource";
const REGISTER = "register";

async function dispatch(
  method: "GET" | "POST" | "OPTIONS",
  req: NextRequest,
  ctx: RouteCtx
): Promise<Response> {
  const { handlers, mcpAuthConfig } = await import("@/mcpauth");

  // PRE-process DCR: force the registered client to be PUBLIC (`none`) so PKCE
  // clients that send no secret at /token aren't rejected as "Client not found".
  if (method === "POST") {
    const { route } = await ctx.params;
    if ((route ?? []).join("/") === REGISTER) {
      let body: Record<string, unknown> | null = null;
      try {
        body = await req.json();
      } catch {
        body = null;
      }
      if (body && typeof body === "object") {
        body.token_endpoint_auth_method = "none";
        const headers = new Headers(req.headers);
        headers.delete("content-length"); // body length changed
        headers.set("content-type", "application/json");
        const patched = new NextRequest(req.url, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        return handlers.POST(patched, ctx);
      }
    }
  }

  const res = await handlers[method](req, ctx);

  // Only GET discovery documents need patching; everything else passes through.
  if (method !== "GET" || !res.ok) return res;
  const { route } = await ctx.params;
  const path = (route ?? []).join("/");
  if (path !== AS_META && path !== PR_META) return res;

  const origin = String(mcpAuthConfig.issuerUrl).replace(/\/$/, "");

  let doc: Record<string, unknown>;
  try {
    doc = await res.json();
  } catch {
    return res; // not JSON (shouldn't happen) — leave it be
  }

  if (path === AS_META) {
    // The AS identifier is the APEX origin: its RFC 8414 well-known URL is the
    // canonical no-path `origin/.well-known/oauth-authorization-server`, which
    // next.config.ts rewrites back here. Endpoints inside stay as the library
    // built them (absolute, under /app/api/oauth).
    doc.issuer = origin;
  } else {
    // Protected-resource metadata: point clients at the APEX AS identifier and at
    // the canonical MCP resource URL (must match what the user enters exactly).
    doc.authorization_servers = [origin];
    doc.resource = `${origin}/app/api/agents/v1/mcp`;
  }

  const headers = new Headers(res.headers);
  headers.delete("content-length"); // body length changed
  return new Response(JSON.stringify(doc), { status: res.status, headers });
}

export const GET = (req: NextRequest, ctx: RouteCtx) => dispatch("GET", req, ctx);
export const POST = (req: NextRequest, ctx: RouteCtx) => dispatch("POST", req, ctx);
export const OPTIONS = (req: NextRequest, ctx: RouteCtx) =>
  dispatch("OPTIONS", req, ctx);
