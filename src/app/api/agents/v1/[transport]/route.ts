// MCP connector — the remote MCP server (Streamable HTTP resource server).
//
// A user connects Claude / ChatGPT / Gemini to this endpoint; the assistant
// can then save/organize passages and Lists in the user's Atrium. `withMcpAuth`
// verifies the OAuth Bearer token (issued by our @mcpauth/auth authorization
// server) and hands the tools the caller's google_id. The tool surface itself
// is defined in ONE place — registerAtriumTools (src/lib/mcp-tools.ts): write +
// safe-read only, scoped to that account. See docs/mcp-connector.md §7.
//
// Externally this is served under Next's /app basePath at /app/api/agents/v1/mcp
// (mcp-handler's [transport] segment = "mcp" for Streamable HTTP). Next strips
// /app before the handler, so mcp-handler's basePath is /api/agents/v1.

import { createMcpHandler } from "mcp-handler";
import { withMcpAuth } from "@/lib/mcp-auth";
import { registerAtriumTools } from "@/lib/mcp-tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handler = withMcpAuth((req, session) => {
  const googleId = session.user.id;

  return createMcpHandler(
    (server) => registerAtriumTools(server, googleId),
    {},
    { basePath: "/api/agents/v1", maxDuration: 60, verboseLogs: false }
  )(req);
});

export { handler as GET, handler as POST, handler as DELETE };
