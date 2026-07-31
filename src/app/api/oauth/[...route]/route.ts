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
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteCtx = { params: Promise<{ route?: string[] }> };

const AS_META = ".well-known/oauth-authorization-server";
const PR_META = ".well-known/oauth-protected-resource";
const REGISTER = "register";
const AUTHORIZE = "authorize";

// `/authorize` is the ONLY authorization-server endpoint a client points a BROWSER
// at. When @mcpauth/auth rejects the request it answers with a raw JSON body
// (`{"error":…}`); a browser / in-app webview renders that as a dead "page
// unavailable / may have been moved permanently" screen with no reason and no way
// back — the reported claude.ai connect-flow symptom. For a browser we instead
// render a small branded HTML page carrying the failure reason and a link back
// into the app. Machine callers (Accept: application/json, e.g. a client polling
// /authorize programmatically) still get the untouched OAuth JSON.
function acceptsHtml(req: NextRequest): boolean {
  const accept = req.headers.get("accept") ?? "";
  return accept.includes("text/html");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function authorizeErrorPage(
  status: number,
  error: string | undefined,
  description: string | undefined,
  appOrigin: string
): Response {
  const reason = escapeHtml(
    description || error || "The authorization request could not be completed."
  );
  const app = escapeHtml(appOrigin);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Couldn't connect to Atrium</title>
<style>
  :root { color-scheme: light; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: #fdfaf7; color: #262219; margin: 0; min-height: 100vh;
    display: flex; align-items: center; justify-content: center; padding: 24px; }
  .card { max-width: 420px; width: 100%; text-align: center; }
  h1 { font-size: 20px; margin: 0 0 12px; }
  p { font-size: 15px; line-height: 1.5; color: #5c554a; margin: 0 0 20px; }
  .reason { font-size: 14px; color: #8a2b1f; background: #fbecea;
    border-radius: 8px; padding: 10px 14px; margin: 0 0 20px; word-break: break-word; }
  a.btn { display: inline-block; background: #a75e0c; color: #fff; text-decoration: none;
    border-radius: 8px; padding: 10px 20px; font-size: 15px; font-weight: 600; }
</style>
</head>
<body>
  <div class="card">
    <h1>Couldn't complete the connection</h1>
    <p>Atrium couldn't authorize this request. You can close this window and try
       connecting again from your assistant.</p>
    <div class="reason">${reason}</div>
    <a class="btn" href="${app}/app">Go to Atrium</a>
  </div>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

async function dispatch(
  method: "GET" | "POST" | "OPTIONS",
  req: NextRequest,
  ctx: RouteCtx
): Promise<Response> {
  const { handlers, mcpAuthConfig } = await import("@/mcpauth");
  const { route } = await ctx.params;
  const path = (route ?? []).join("/");
  const origin = String(mcpAuthConfig.issuerUrl).replace(/\/$/, "");

  // Log every AS request/response so the connect flow is diagnosable from the
  // server logs (this route previously emitted nothing — the class of silent
  // failure that made the earlier MCP-OAuth bugs so hard to pin down).
  logger.info("oauth.request", { method, path });
  let res: Response;
  try {
    res = await handle();
  } catch (err) {
    // A thrown handler would otherwise surface as a bare Next 500 — for a browser
    // hitting /authorize that reads as "page unavailable". Log it and, for a
    // browser, render the same legible page; re-throw for machine callers so the
    // framework's error contract is unchanged.
    logger.error("oauth.authorize_error", {
      method,
      path,
      error: err instanceof Error ? err.message : String(err),
    });
    if (method === "GET" && path === AUTHORIZE && acceptsHtml(req)) {
      return authorizeErrorPage(500, "server_error", undefined, origin);
    }
    throw err;
  }
  logger.info("oauth.response", { method, path, status: res.status });

  // Browser-facing `/authorize` errors → a legible HTML page instead of raw JSON.
  if (method === "GET" && path === AUTHORIZE && !res.ok && acceptsHtml(req)) {
    let error: string | undefined;
    let description: string | undefined;
    try {
      const body = (await res.clone().json()) as {
        error?: string;
        error_description?: string;
      };
      error = body.error;
      description = body.error_description;
    } catch {
      /* non-JSON error body — fall back to the generic message */
    }
    logger.warn("oauth.authorize_error", { status: res.status, error, description });
    return authorizeErrorPage(res.status, error, description, origin);
  }

  // Consent page (200 HTML) → make the "Allow" form POST straight at the /app route.
  // @mcpauth/auth builds the form `action` from issuerUrl WITHOUT Next's /app basePath
  // (`${origin}/api/oauth/authorize?…`), so submitting Allow POSTs to the APEX and
  // relies on the next.config `/api/:path*`→`/app/…` **308** to bridge it — the browser
  // then has to RE-POST its body across that redirect. Some browsers / mobile networks
  // (reported on iOS) fail to re-submit the POST body across the 308, producing a
  // connection-level "this site can't be reached" with NO HTTP response — right after
  // "Allow", which is exactly the reported symptom (every GET before it targets /app
  // directly and works). Rewriting the action to the absolute /app URL makes the consent
  // POST a single direct hop (a direct POST to /app/api/oauth/authorize is verified to
  // 302 to the client callback — no 308 involved).
  if (method === "GET" && path === AUTHORIZE && res.ok) {
    const ct = res.headers.get("content-type") ?? "";
    if (ct.includes("text/html")) {
      const html = await res.text();
      const fixed = html
        .replaceAll(`action="${origin}/api/oauth/`, `action="${origin}/app/api/oauth/`)
        .replaceAll('action="/api/oauth/', 'action="/app/api/oauth/');
      const headers = new Headers(res.headers);
      headers.delete("content-length"); // body length changed
      if (fixed !== html) logger.info("oauth.consent_action_rewritten", {});
      return new Response(fixed, { status: res.status, headers });
    }
  }
  return res;

  async function handle(): Promise<Response> {
  // PRE-process DCR: force the registered client to be PUBLIC (`none`) so PKCE
  // clients that send no secret at /token aren't rejected as "Client not found".
  if (method === "POST") {
    if (path === REGISTER) {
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

  const r = await handlers[method](req, ctx);

  // Only GET discovery documents need patching; everything else passes through.
  if (method !== "GET" || !r.ok) return r;
  if (path !== AS_META && path !== PR_META) return r;

  let doc: Record<string, unknown>;
  try {
    doc = await r.json();
  } catch {
    return r; // not JSON (shouldn't happen) — leave it be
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

  const headers = new Headers(r.headers);
  headers.delete("content-length"); // body length changed
  return new Response(JSON.stringify(doc), { status: r.status, headers });
  }
}

export const GET = (req: NextRequest, ctx: RouteCtx) => dispatch("GET", req, ctx);
export const POST = (req: NextRequest, ctx: RouteCtx) => dispatch("POST", req, ctx);
export const OPTIONS = (req: NextRequest, ctx: RouteCtx) =>
  dispatch("OPTIONS", req, ctx);
