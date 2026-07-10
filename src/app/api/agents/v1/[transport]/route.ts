// MCP connector — the remote MCP server (Streamable HTTP resource server).
//
// A user connects Claude / ChatGPT / Gemini to this endpoint; the assistant can
// then save a passage or a link into the user's Atrium. `withMcpAuth` verifies
// the OAuth Bearer token (issued by our @mcpauth/auth authorization server) and
// hands the tools the caller's google_id. Tools are write-only and scoped to
// that account. See docs/mcp-connector.md §7.
//
// Externally this is served under Next's /app basePath at /app/api/agents/v1/mcp
// (mcp-handler's [transport] segment = "mcp" for Streamable HTTP). Next strips
// /app before the handler, so mcp-handler's basePath is /api/agents/v1.

import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { withMcpAuth } from "@/lib/mcp-auth";
import { runSavePassage, runSaveLink } from "@/lib/mcp-tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handler = withMcpAuth((req, session) => {
  const googleId = session.user.id;

  return createMcpHandler(
    (server) => {
      server.registerTool(
        "save_passage",
        {
          title: "Save passage to Atrium",
          description:
            "Save a passage of text to the user's Atrium so they can listen to " +
            "it later. Pass the passage as Markdown or plain text.",
          inputSchema: {
            text: z
              .string()
              .min(1)
              .describe("The passage to save, as Markdown or plain text."),
            title: z
              .string()
              .optional()
              .describe("Optional title. Derived from the text when omitted."),
            source_url: z
              .string()
              .url()
              .optional()
              .describe("Optional URL the passage came from."),
          },
        },
        async (args) => runSavePassage(googleId, args)
      );

      server.registerTool(
        "save_link",
        {
          title: "Save link to Atrium (beta)",
          description:
            "(beta) Save a web link to the user's Atrium reading list. Atrium " +
            "fetches the page title and preview. Link saving is still in beta.",
          inputSchema: {
            url: z
              .string()
              .url()
              .describe("The URL of the page to save to the reading list."),
            title: z
              .string()
              .optional()
              .describe("Optional title override. Page metadata is used otherwise."),
          },
        },
        async (args) => runSaveLink(googleId, args)
      );
    },
    {},
    { basePath: "/api/agents/v1", maxDuration: 60, verboseLogs: false }
  )(req);
});

export { handler as GET, handler as POST, handler as DELETE };
