// The MCP connector's tool logic, factored out of the route handler so it's
// unit-testable and so the transport wiring (src/app/api/agents/v1) stays thin.
// Each tool is a thin, rate-limited wrapper over the shared save helpers
// (src/lib/save-content) and the passages/lists data modules, scoped to the
// caller's own Atrium account.
//
// Surface policy (owner-ruled): write + safe-read only. No archive/delete of
// passages or lists is reachable with an agent token, and the article/link
// insert is NOT part of this surface (links are gated off in-app; agents save
// passages). registerAtriumTools below is the ONE place the surface is defined
// — the route, the tests, and the skills/ validation all key on it.

import { z } from "zod";
import { savePassage, SaveContentError } from "@/lib/save-content";
import { fetchPassageText, PassageFetchError } from "@/lib/fetch-passage-text";
import {
  getSnippets,
  getArchivedSnippets,
  getSnippet,
  updateSnippet,
  type Snippet,
} from "@/lib/snippets-db";
import { getItems, getArchivedItems, type Item } from "@/lib/db";
import {
  getLists,
  getArchivedLists,
  getList,
  getListChildren,
  createList,
  updateList,
  addToList,
  removeFromList,
  type ListSummary,
} from "@/lib/lists-db";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import { mintImportToken } from "@/lib/import-session";
import { readSkillFile } from "@/lib/skills-fs";
import { issuerOrigin } from "@/lib/issuer-origin";
import { rateLimit } from "@/lib/rate-limit";
import { logger } from "@/lib/logger";

// Batch caps. 50 mirrors the import endpoint (a book chapterized by the
// importing-passages skill lands in a handful of calls); 20 URLs bounds a
// single call to ~20 serial server-side fetches (≤15s each worst-case).
export const MAX_BATCH_PASSAGES = 50;
export const MAX_BATCH_URLS = 20;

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

// Typed entries for list_collection — the wide union the agent reads the
// library through. Bodies deliberately excluded (get_passage's job) so a
// listing never floods the agent's context; listen_minutes uses the same
// 200-wpm estimate the app shows.
const passageEntry = (s: Snippet) => ({
  item_type: "passage" as const,
  id: s.id,
  title: s.title,
  source_url: s.source_url,
  list_id: s.list_id,
  word_count: countWords(s.body_markdown),
  listen_minutes: listenMinutes(countWords(s.body_markdown)),
  created_at: s.created_at,
});

const articleEntry = (i: Item) => ({
  item_type: "article" as const,
  id: i.id,
  title: i.title,
  url: i.url,
  is_read: i.is_read,
  list_id: i.list_id,
  created_at: i.created_at,
});

const listEntry = (l: ListSummary) => ({
  item_type: "list" as const,
  id: l.id,
  title: l.title,
  item_count: l.item_count,
  created_at: l.created_at,
});

export interface SavePassageArgs {
  text: string;
  title?: string;
  source_url?: string;
}

export interface SavePassagesArgs {
  passages: SavePassageArgs[];
}

// Batch save: ONE rate-limit slot per call (the cap bounds the work), so a
// bulk import is a handful of calls instead of hundreds fighting the limiter.
export async function runSavePassages(
  googleId: string,
  args: SavePassagesArgs
): Promise<McpToolResult> {
  const passages = Array.isArray(args.passages) ? args.passages : [];
  if (passages.length === 0) return fail("No passages provided.");
  if (passages.length > MAX_BATCH_PASSAGES) {
    return fail(
      `Too many passages in one call (max ${MAX_BATCH_PASSAGES}). Split into smaller batches.`
    );
  }
  if (!rateLimit(`mcp:passages:${googleId}`, 20, 60_000)) {
    return fail("Rate limit reached (20 batches/min). Try again in a minute.");
  }

  const saved: string[] = [];
  const errors: string[] = [];
  for (const [i, p] of passages.entries()) {
    try {
      const snippet = await savePassage(
        googleId,
        { text: p.text, title: p.title, sourceUrl: p.source_url },
        "agent"
      );
      saved.push(snippet.title);
    } catch (e) {
      if (e instanceof SaveContentError) {
        errors.push(`#${i}: ${e.message}`);
      } else {
        throw e;
      }
    }
  }
  logger.info("mcp.save_passages", { saved: saved.length, failed: errors.length });

  // Partial success is NOT a tool error — the agent needs to see what landed.
  const lines = [`Saved ${saved.length} of ${passages.length} passages to your Atrium.`];
  if (saved.length) lines.push(...saved.map((t) => `- "${t}"`));
  if (errors.length) lines.push("Failed:", ...errors.map((e) => `- ${e}`));
  return saved.length ? ok(lines.join("\n")) : fail(lines.join("\n"));
}

export interface SavePassagesFromUrlsArgs {
  urls: { url: string; title?: string }[];
}

// URL ingestion: the body is fetched SERVER-SIDE (raw text/markdown only —
// see fetch-passage-text.ts for why no HTML), so large content never has to
// pass through the model's context. Combined with a public staging URL (Drive
// share, signed GCS URL, paste service) this is the zero-context bulk path.
export async function runSavePassagesFromUrls(
  googleId: string,
  args: SavePassagesFromUrlsArgs
): Promise<McpToolResult> {
  const urls = Array.isArray(args.urls) ? args.urls : [];
  if (urls.length === 0) return fail("No URLs provided.");
  if (urls.length > MAX_BATCH_URLS) {
    return fail(
      `Too many URLs in one call (max ${MAX_BATCH_URLS}). Split into smaller batches.`
    );
  }
  // 10/min like the old link path — each call may do up to 20 server fetches.
  if (!rateLimit(`mcp:urls:${googleId}`, 10, 60_000)) {
    return fail("Rate limit reached (10 URL batches/min). Try again in a minute.");
  }

  const saved: string[] = [];
  const errors: string[] = [];
  for (const u of urls) {
    try {
      const { text } = await fetchPassageText(u.url);
      const snippet = await savePassage(
        googleId,
        { text, title: u.title, sourceUrl: u.url },
        "agent"
      );
      saved.push(snippet.title);
    } catch (e) {
      if (e instanceof PassageFetchError || e instanceof SaveContentError) {
        errors.push(`${u.url}: ${e.message}`);
      } else {
        throw e;
      }
    }
  }
  logger.info("mcp.save_passages_from_urls", {
    saved: saved.length,
    failed: errors.length,
  });

  const lines = [`Saved ${saved.length} of ${urls.length} URLs as passages.`];
  if (saved.length) lines.push(...saved.map((t) => `- "${t}"`));
  if (errors.length) lines.push("Failed:", ...errors.map((e) => `- ${e}`));
  return saved.length ? ok(lines.join("\n")) : fail(lines.join("\n"));
}

export interface ListCollectionArgs {
  status?: "active" | "archived";
  list_id?: string;
}

// The unified library read. Default = the user's Collection exactly as the
// app shows it (lists + articles + UN-listed passages). With list_id = that
// list's children — the read that makes in-list content visible to agents
// (the app's Collection queries exclude in-list rows by design, so a
// passages-only listing goes blind the moment content is organized).
export async function runListCollection(
  googleId: string,
  args: ListCollectionArgs
): Promise<McpToolResult> {
  if (args.list_id) {
    const list = await getList(googleId, args.list_id);
    if (!list) return fail(`List ${args.list_id} not found.`);
    const children = await getListChildren(googleId, args.list_id);
    return ok(
      JSON.stringify({
        list: {
          id: list.id,
          title: list.title,
          item_count: list.item_count,
          archival_status: list.archival_status,
        },
        entries: [
          ...children.items.map(articleEntry),
          ...children.snippets.map(passageEntry),
        ],
      })
    );
  }

  const archived = args.status === "archived";
  const [lists, items, snippets] = await Promise.all([
    archived ? getArchivedLists(googleId) : getLists(googleId),
    archived ? getArchivedItems(googleId) : getItems(googleId),
    archived ? getArchivedSnippets(googleId) : getSnippets(googleId),
  ]);
  return ok(
    JSON.stringify({
      entries: [
        ...lists.map(listEntry),
        ...items.map(articleEntry),
        ...snippets.map(passageEntry),
      ],
    })
  );
}

export async function runGetPassage(
  googleId: string,
  args: { id: string }
): Promise<McpToolResult> {
  const snippet = await getSnippet(googleId, args.id);
  if (!snippet) return fail(`Passage ${args.id} not found.`);
  return ok(
    JSON.stringify({ ...passageEntry(snippet), body_markdown: snippet.body_markdown })
  );
}

export interface RenameItemArgs {
  item_type: "passage" | "list";
  id: string;
  title: string;
}

// Rename-only write: non-destructive (nothing hidden or lost), same 500-char
// title convention as the app's edit surfaces.
export async function runRenameItem(
  googleId: string,
  args: RenameItemArgs
): Promise<McpToolResult> {
  const title = typeof args.title === "string" ? args.title.trim().slice(0, 500) : "";
  if (!title) return fail("Title is empty.");
  if (args.item_type === "list") {
    await updateList(googleId, args.id, { title });
  } else {
    await updateSnippet(googleId, args.id, { title });
  }
  logger.info("mcp.rename_item", { itemType: args.item_type });
  return ok(`Renamed the ${args.item_type} to "${title}".`);
}

export interface SetRefinedMarkdownArgs {
  id: string;
  refined_markdown: string | null;
}

// Edit the REFINEMENT overlay, never the canonical body: refined_markdown
// drives display + speech when present, and null reverts to the original —
// so an agent "edit" is always undoable in the app (Revert). Mirrors the
// app's PATCH semantics; provenance is stamped refine_prompt_version 'agent'.
export async function runSetRefinedMarkdown(
  googleId: string,
  args: SetRefinedMarkdownArgs
): Promise<McpToolResult> {
  const snippet = await getSnippet(googleId, args.id);
  if (!snippet) return fail(`Passage ${args.id} not found.`);

  if (args.refined_markdown === null) {
    await updateSnippet(googleId, args.id, {
      refined_markdown: null,
      refined_at: null,
      refine_prompt_version: null,
    });
    logger.info("mcp.set_refined_markdown", { reverted: true });
    return ok(`Reverted "${snippet.title}" to its original text.`);
  }

  const refined =
    typeof args.refined_markdown === "string" ? args.refined_markdown : "";
  if (!refined.trim()) {
    return fail("Refined markdown is empty — pass null to revert instead.");
  }
  await updateSnippet(googleId, args.id, {
    refined_markdown: refined,
    refined_at: new Date().toISOString(),
    refine_prompt_version: "agent",
  });
  logger.info("mcp.set_refined_markdown", { reverted: false });
  return ok(
    `Updated the refined text of "${snippet.title}" (the original body is kept; the user can revert in the app).`
  );
}

export async function runListLists(googleId: string): Promise<McpToolResult> {
  const lists = await getLists(googleId);
  return ok(
    JSON.stringify({
      lists: lists.map((l) => ({ id: l.id, title: l.title, item_count: l.item_count })),
    })
  );
}

export async function runCreateList(
  googleId: string,
  args: { title: string }
): Promise<McpToolResult> {
  const title = typeof args.title === "string" ? args.title.trim().slice(0, 500) : "";
  if (!title) return fail("List name is empty.");
  // Same budget as the HTTP lists route.
  if (!rateLimit(`mcp:list:${googleId}`, 20, 60_000)) {
    return fail("Rate limit reached (20 lists/min). Try again in a minute.");
  }
  const list = await createList(googleId, title);
  logger.info("mcp.create_list", { listId: list.id });
  return ok(`Created the list "${list.title}" (id: ${list.id}).`);
}

export interface AddPassagesToListArgs {
  list_id: string;
  passage_ids: string[];
}

export async function runAddPassagesToList(
  googleId: string,
  args: AddPassagesToListArgs
): Promise<McpToolResult> {
  const ids = Array.isArray(args.passage_ids) ? args.passage_ids : [];
  if (ids.length === 0) return fail("No passage ids provided.");
  try {
    for (const id of ids) {
      await addToList(googleId, args.list_id, "passage", id);
    }
  } catch (e) {
    if (e instanceof Error && e.message === "List not found") {
      return fail(`List ${args.list_id} not found.`);
    }
    throw e;
  }
  logger.info("mcp.add_passages_to_list", { count: ids.length });
  return ok(`Added ${ids.length} passage(s) to the list.`);
}

export async function runRemoveFromList(
  googleId: string,
  args: { passage_ids: string[] }
): Promise<McpToolResult> {
  const ids = Array.isArray(args.passage_ids) ? args.passage_ids : [];
  if (ids.length === 0) return fail("No passage ids provided.");
  for (const id of ids) {
    await removeFromList(googleId, "passage", id);
  }
  logger.info("mcp.remove_passages_from_list", { count: ids.length });
  return ok(`Removed ${ids.length} passage(s) from their list.`);
}

// The public path of the import endpoint (Next serves the app under /app).
function importEndpoint(): string {
  return `${issuerOrigin()}/app/api/agents/v1/import`;
}

// Mint an ephemeral bulk-import credential (see src/lib/import-session.ts).
// Only reachable over an authenticated MCP call, so possession of the returned
// token proves a live OAuth grant existed at mint time; the endpoint re-checks
// the grant on every request, so Disconnect revokes immediately.
export async function runBeginImportSession(googleId: string): Promise<McpToolResult> {
  // Minting is cheap to spam; 5/min is plenty for real flows (one per import).
  if (!rateLimit(`mcp:import-session:${googleId}`, 5, 60_000)) {
    return fail("Rate limit reached (5 import sessions/min). Try again in a minute.");
  }
  const { token, expiresAt } = mintImportToken(googleId);
  logger.info("mcp.begin_import_session", {});
  return ok(
    JSON.stringify({
      endpoint: importEndpoint(),
      token,
      expires_at: expiresAt,
      instructions:
        "POST JSON {passages: [{text, title?, source_url?}], list_id?} with header " +
        `'Authorization: Bearer <token>'. Max ${MAX_BATCH_PASSAGES} passages per request. ` +
        "The token is single-user, insert-only, and expires at expires_at.",
    })
  );
}

// Frontmatter is for skill loaders; the guide inlines only the body.
const stripFrontmatter = (md: string) => md.replace(/^---\n[\s\S]*?\n---\n/, "");

// The self-driving onboarding tool: returns the full Atrium playbook — a tool
// cheat-sheet plus the CANONICAL skills/*/SKILL.md bodies — so an agent works
// well with zero setup. Installing the skills (URLs + commands included) is an
// optional upgrade that persists the guidance across conversations.
export async function runGetStarted(): Promise<McpToolResult> {
  const origin = issuerOrigin();
  const base = `${origin}/app/api/agents/v1/skills`;
  const [importing, organizing] = await Promise.all([
    readSkillFile("importing-passages", ["SKILL.md"]),
    readSkillFile("organizing-lists", ["SKILL.md"]),
  ]);
  logger.info("mcp.get_started", {});

  const cheatSheet = [
    "# Working with Atrium",
    "",
    "Atrium turns saved text into listenable passages. Tools on this connector",
    "(all scoped to the connected user's account):",
    "",
    "- get_started — this guide.",
    "- save_passages — save text you already have (batch ≤" +
      `${MAX_BATCH_PASSAGES}).`,
    "- save_passages_from_urls — server-side fetch of raw text/markdown URLs" +
      " (content never enters your context).",
    "- begin_import_session — mint an upload credential for bulk-importing" +
      " large local files via direct POST.",
    "- list_collection / get_passage — browse the library as typed entries" +
      " (list | article | passage; pass list_id for a list's contents;" +
      " listings never return bodies).",
    "- list_lists / create_list / add_passages_to_list /" +
      " remove_passages_from_list — organize passages into Lists.",
    "- rename_item — retitle a passage or List (non-destructive).",
    "- set_refined_markdown — edit a passage's refined display/speech text;" +
      " the original body is never modified, null reverts.",
    "",
    "Archive/delete are deliberately not available here — they stay in the app.",
  ].join("\n");

  const install = [
    "# Optional: install these skills for persistence",
    "",
    "The two guides above are also packaged as Agent Skills. Installing them",
    "keeps this guidance available in every conversation without calling",
    "get_started.",
    "",
    `- Index of files: ${base}`,
    "- Claude Code (run these; they only write into your skills folder):",
    "```bash",
    "mkdir -p ~/.claude/skills/importing-passages/scripts ~/.claude/skills/organizing-lists",
    `curl -o ~/.claude/skills/importing-passages/SKILL.md ${base}/importing-passages/SKILL.md`,
    `curl -o ~/.claude/skills/importing-passages/scripts/split_markdown.py ${base}/importing-passages/scripts/split_markdown.py`,
    `curl -o ~/.claude/skills/organizing-lists/SKILL.md ${base}/organizing-lists/SKILL.md`,
    "```",
    "- claude.ai: download the files above, zip each folder, and upload under",
    "  Settings → Capabilities → Skills.",
  ].join("\n");

  const sections = [cheatSheet];
  if (importing) sections.push(stripFrontmatter(importing));
  if (organizing) sections.push(stripFrontmatter(organizing));
  sections.push(install);
  return ok(sections.join("\n\n---\n\n"));
}

// ---------------------------------------------------------------------------
// Registration — the single definition of the agent-visible surface.
// ---------------------------------------------------------------------------

export const AGENT_TOOL_NAMES = [
  "get_started",
  "save_passages",
  "save_passages_from_urls",
  "list_collection",
  "get_passage",
  "list_lists",
  "create_list",
  "add_passages_to_list",
  "remove_passages_from_list",
  "rename_item",
  "set_refined_markdown",
  "begin_import_session",
] as const;

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

// Structural subset of the MCP SDK's McpServer that we actually use, so this
// module stays unit-testable without the transport. The callback takes `any`
// on purpose: each registration passes a precisely-typed closure, and the real
// McpServer's generically-inferred callback must stay assignable.
interface AtriumToolServer {
  registerTool(
    name: string,
    config: {
      title: string;
      description: string;
      inputSchema?: Record<string, z.ZodTypeAny>;
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    cb: (args: any) => Promise<McpToolResult>
  ): unknown;
}

export function registerAtriumTools(server: AtriumToolServer, googleId: string): void {
  server.registerTool(
    "get_started",
    {
      title: "How to work with Atrium",
      description:
        "Returns the full guide to this connector: which tool to use for " +
        "which situation (saving, bulk-importing, organizing into Lists) and " +
        "how to optionally install the Atrium Agent Skills for persistence. " +
        "Call this first when doing substantial work with Atrium.",
    },
    async () => runGetStarted()
  );

  server.registerTool(
    "save_passages",
    {
      title: "Save passages to Atrium",
      description:
        `Save one or more passages (up to ${MAX_BATCH_PASSAGES} per call) of ` +
        "Markdown or plain text you already have (pasted or authored). For " +
        "large local files, prefer begin_import_session so the content never " +
        "enters your context.",
      inputSchema: {
        passages: z
          .array(
            z.object({
              text: z.string().min(1).describe("Passage body, Markdown or plain text."),
              title: z.string().optional(),
              source_url: z.string().url().optional(),
            })
          )
          .min(1)
          .max(MAX_BATCH_PASSAGES),
      },
    },
    async (args: SavePassagesArgs) => runSavePassages(googleId, args)
  );

  server.registerTool(
    "save_passages_from_urls",
    {
      title: "Save passages from raw text/markdown URLs",
      description:
        "Fetch raw text or Markdown files server-side and save each as a " +
        "passage — the content never passes through your context. Accepts " +
        "text/plain and text/markdown ONLY; HTML pages are rejected (extract " +
        "the article yourself and use save_passages instead).",
      inputSchema: {
        urls: z
          .array(
            z.object({
              url: z.string().url().describe("Public https URL of a raw .md/.txt file."),
              title: z.string().optional(),
            })
          )
          .min(1)
          .max(MAX_BATCH_URLS),
      },
    },
    async (args: SavePassagesFromUrlsArgs) => runSavePassagesFromUrls(googleId, args)
  );

  server.registerTool(
    "list_collection",
    {
      title: "Browse the user's Atrium library",
      description:
        "List the user's library as typed entries (item_type: list | article " +
        "| passage) with metadata — never passage bodies. Without list_id: " +
        "the Collection (lists, articles, un-listed passages). With list_id: " +
        "that list's contents. Passages carry word_count and listen_minutes.",
      inputSchema: {
        status: z.enum(["active", "archived"]).optional().describe("Defaults to active."),
        list_id: z
          .string()
          .optional()
          .describe("Return this list's contents instead of the Collection."),
      },
    },
    async (args: ListCollectionArgs) => runListCollection(googleId, args)
  );

  server.registerTool(
    "get_passage",
    {
      title: "Get one passage from Atrium",
      description: "Fetch a single passage including its full Markdown body.",
      inputSchema: {
        id: z.string().min(1).describe("The passage id (from list_collection)."),
      },
    },
    async (args: { id: string }) => runGetPassage(googleId, args)
  );

  server.registerTool(
    "list_lists",
    {
      title: "List the user's Lists",
      description:
        "List the user's Lists (named groups of passages) with id, title and item count.",
    },
    async () => runListLists(googleId)
  );

  server.registerTool(
    "create_list",
    {
      title: "Create a List in Atrium",
      description: "Create a new, empty List the user can group passages into.",
      inputSchema: {
        title: z.string().min(1).describe("The list's name."),
      },
    },
    async (args: { title: string }) => runCreateList(googleId, args)
  );

  server.registerTool(
    "add_passages_to_list",
    {
      title: "Add passages to a List",
      description:
        "Put existing passages into a List (they move from the Collection into " +
        "the list, newest first). Get ids from list_collection or a save result.",
      inputSchema: {
        list_id: z.string().min(1).describe("Target list id (from list_lists/create_list)."),
        passage_ids: z.array(z.string().min(1)).min(1),
      },
    },
    async (args: AddPassagesToListArgs) => runAddPassagesToList(googleId, args)
  );

  server.registerTool(
    "remove_passages_from_list",
    {
      title: "Remove passages from their List",
      description:
        "Take passages out of whatever List they're in; they return to the top " +
        "of the user's Collection (or Archive if the list was archived).",
      inputSchema: {
        passage_ids: z.array(z.string().min(1)).min(1),
      },
    },
    async (args: { passage_ids: string[] }) => runRemoveFromList(googleId, args)
  );

  server.registerTool(
    "rename_item",
    {
      title: "Rename a passage or List",
      description:
        "Set a new title on a passage or a List. Non-destructive — content " +
        "is never changed by a rename.",
      inputSchema: {
        item_type: z.enum(["passage", "list"]),
        id: z.string().min(1),
        title: z.string().min(1).describe("The new title."),
      },
    },
    async (args: RenameItemArgs) => runRenameItem(googleId, args)
  );

  server.registerTool(
    "set_refined_markdown",
    {
      title: "Edit a passage's refined text",
      description:
        "Set or revert a passage's REFINED markdown — the display/speech " +
        "overlay used for cleanup (fixing OCR noise, TTS-unfriendly " +
        "formatting). The original body is never modified and the user can " +
        "always revert in the app. Pass null to revert to the original.",
      inputSchema: {
        id: z.string().min(1).describe("The passage id."),
        refined_markdown: z
          .string()
          .nullable()
          .describe("The refined Markdown, or null to revert to the original."),
      },
    },
    async (args: SetRefinedMarkdownArgs) => runSetRefinedMarkdown(googleId, args)
  );

  server.registerTool(
    "begin_import_session",
    {
      title: "Begin a bulk-import session",
      description:
        "Mint a short-lived upload credential for bulk-importing passages via " +
        "direct HTTP POST — use when importing large/local content (books, long " +
        "documents) so the text never passes through your context. Returns the " +
        "endpoint URL, a bearer token and its expiry. The token is insert-only " +
        "and dies when the user disconnects this connector.",
    },
    async () => runBeginImportSession(googleId)
  );
}
