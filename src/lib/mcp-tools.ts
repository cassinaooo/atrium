// The MCP connector's tool logic, factored out of the route handler so it's
// unit-testable and so the transport wiring (src/app/api/agents/v1) stays thin. Each
// tool is a thin, rate-limited wrapper over the shared save helpers
// (src/lib/save-content), scoped to the caller's own Atrium account.

import { savePassage, saveLink, SaveContentError } from "@/lib/save-content";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

export interface McpToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  // The MCP SDK's CallToolResult carries an open index signature; mirror it so
  // these results are assignable to a registerTool callback's return type.
  [x: string]: unknown;
}

const ok = (text: string): McpToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): McpToolResult => ({
  content: [{ type: "text", text }],
  isError: true,
});

export interface SavePassageArgs {
  text: string;
  title?: string;
  source_url?: string;
}

// `googleId` is the Atrium user id captured from the NextAuth session at OAuth
// authorize time (src/mcpauth.ts), so a save always lands in the right account.
export async function runSavePassage(
  googleId: string,
  args: SavePassageArgs
): Promise<McpToolResult> {
  // NOTE: rateLimit is in-process (per serverless instance) — a shared-store
  // limiter is a follow-up for this public write surface (docs/mcp-connector.md §4).
  if (!rateLimit(`mcp:passage:${googleId}`, 20, 60_000)) {
    return fail("Rate limit reached (20 passages/min). Try again in a minute.");
  }
  try {
    const snippet = await savePassage(
      googleId,
      {
        text: args.text,
        title: args.title,
        sourceUrl: args.source_url,
      },
      // Mark connector saves so analytics can tell agent-ingested content apart.
      "agent"
    );
    logger.info("mcp.save_passage", { snippetId: snippet.id });
    return ok(`Saved the passage "${snippet.title}" to your Atrium.`);
  } catch (e) {
    if (e instanceof SaveContentError) return fail(e.message);
    throw e;
  }
}

export interface SaveLinkArgs {
  url: string;
  title?: string;
}

export async function runSaveLink(
  googleId: string,
  args: SaveLinkArgs
): Promise<McpToolResult> {
  if (!rateLimit(`mcp:link:${googleId}`, 10, 60_000)) {
    return fail("Rate limit reached (10 links/min). Try again in a minute.");
  }
  try {
    const item = await saveLink(googleId, { url: args.url, title: args.title }, "agent");
    logger.info("mcp.save_link", { itemId: item.id });
    return ok(`Saved "${item.title}" to your Atrium reading list.`);
  } catch (e) {
    if (e instanceof SaveContentError) return fail(e.message);
    throw e;
  }
}
