// Resource-server guard for the MCP endpoint.
//
// Verifies the incoming OAuth Bearer token via @mcpauth/auth's `auth()` (a DB
// lookup against oauth_token). On failure it returns a JSON-RPC 401 whose
// WWW-Authenticate header points MCP clients at our Protected Resource Metadata
// (RFC 9728) so they can discover the authorization server and run the OAuth
// flow. Mirrors the @mcpauth/auth Next example, pointed at the
// oauth-protected-resource document.

import type { AuthenticatedTokenData } from "@mcpauth/auth";
import { type NextRequest, NextResponse } from "next/server";

type McpAuthHandler = (
  req: NextRequest,
  session: AuthenticatedTokenData
) => Response | Promise<Response>;

export function withMcpAuth(handler: McpAuthHandler) {
  return async (req: NextRequest): Promise<Response> => {
    // Lazy import: @mcpauth/auth throws at module load without the signing secret
    // (MCP_AUTH_SECRET) in production, so keep it out of the build's page-data
    // collection (deferred to request time, when the secret is wired).
    const { auth: mcpAuth, mcpAuthConfig } = await import("@/mcpauth");
    const session = await mcpAuth(req);

    if (!session || !session.user?.id) {
      const issuer = (mcpAuthConfig.issuerUrl ?? "http://localhost:3000")
        .toString()
        .replace(/\/$/, "");
      const path = mcpAuthConfig.issuerPath ?? "/app/api/oauth";
      const resourceMetadata = `${issuer}${path}/.well-known/oauth-protected-resource`;
      const wwwAuthenticate = `Bearer resource_metadata="${resourceMetadata}"`;

      return NextResponse.json(
        {
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Unauthorized: authentication required",
          },
          id: null,
        },
        { status: 401, headers: { "WWW-Authenticate": wwwAuthenticate } }
      );
    }

    return handler(req, session);
  };
}
