---
name: project-agent-skills
description: PR #264 — expanded MCP tool surface (passages+lists, save_link removed) + user-facing Agent Skills in top-level skills/ + zero-context bulk import via ephemeral HMAC session tokens
metadata:
  type: project
---

PR #264 (`feature/agent-skills`). Extends [[project-mcp-connector]]; doc UPDATE
note at top of `docs/mcp-connector.md`.

- **Surface is defined in ONE place:** `registerAtriumTools` (`src/lib/mcp-tools.ts`)
  + `AGENT_TOOL_NAMES`. The route, the registration unit test AND the skills
  validation (`tests/unit/agent-skills.test.ts`) all key on it — adding/renaming a
  tool without updating the skills fails the build (tool-name drift guard).
- **Owner rulings:** write + safe-read only (NO archive/delete via agent token);
  `save_link` REMOVED from the agent surface; skills live in top-level `skills/`
  (user-facing — NOT `.claude/skills/`, which is internal dev tooling); batch tools
  consume ONE rate-limit slot per call (cap bounds the work: ≤50 passages, ≤20 URLs).
- **NO HTML extraction, deliberately.** `save_passages_from_urls` accepts raw
  text/markdown only (`fetch-passage-text.ts`, ssrfSafeFetch, 1 MB cap); HTML gets a
  TEACHING error routing the agent to extract with its own tools + `save_passages`.
  Owner: early attempts at server-side article extraction = unreliable general-crawler
  problem; don't reintroduce.
- **Zero-context bulk import:** `begin_import_session` (MCP tool, so only mintable on
  an authenticated connection) → sealed HMAC token (`src/lib/import-session.ts`,
  signed with existing MCP_AUTH_SECRET, 30-min TTL, insert-only) → agent script POSTs
  chunks to `/api/agents/v1/import` (optional `list_id` lands them in a List). Token
  passes through model context by design — containment = TTL + insert-only scope.
  **Revocation:** endpoint checks `getMcpConnectionStatus().connected` per request, so
  Settings→Disconnect kills all derived tokens. Owner explicitly rejected a Settings
  PAT ("no user token management"); this mint-from-OAuth pattern is the answer.
- **MCP context economics (why these shapes):** MCP tool args are model-emitted
  tokens, so any text saved via a tool must transit context. Circumventions: URL
  ingestion (server fetches) and the import session (script uploads from disk).
  `list_passages` returns metadata ONLY (never bodies) for the same reason.
- **Gotcha:** structural `AtriumToolServer` interface's callback must take `any`
  (not `never`) or the real `McpServer` isn't assignable (contravariance).
- **Skills authoring:** followed Anthropic best-practices (gerund names, third-person
  "Use when" descriptions ≤1024 chars, <500-line bodies, scripts executed-not-read).
  `agent-skills.test.ts` enforces the frontmatter rules + that split_markdown.py stays
  network/credential-free (regex guards incl. the word "token").

**Preview E2E probe (validated 2026-07-25 on PR #264's preview):** the whole
chain works headless against a protection-bypassed preview: DCR → consent
(DISABLE_AUTH → test-user) → token → tools/list (10 tools, no save_link) →
save_passages → create_list → add_passages_to_list → begin_import_session →
raw POST /import (landed in list) → DELETE /api/mcp/connection → both bearers
401 (revocation proven). Recipe gotchas: `vercel curl` passes curl args only
AFTER `--` (`-d` collides with the CLI's debug flag); get the reusable bypass
header via `--debug` ("Using existing protection bypass token…") then drive
plain curl with `x-vercel-protection-bypass` + `x-vercel-set-bypass-cookie`
(first hit 307s back setting `_vercel_jwt`, keep a cookie jar); consent POST
must go to the /app path (old curl lacks --post308 for the /api 308 bridge).
On preview the advertised import `endpoint` is the per-deploy VERCEL_URL
(MCP_ISSUER_URL is prod-only) — correct on prod. Clean up probe content with
DELETE /app/api/lists/{id}?mode=delete-items as the DISABLE_AUTH test user.

**Passage-size envelope (owner-measured 2026-07-25):** a single 534-paragraph /
~267k-char passage (Magnifica Humanitas encyclical) opens and plays in the app
("kinda stuttery", owner fixing). split_markdown.py caps are calibrated to it:
500 paragraphs AND 260,000 chars (encyclical rounded down to nearest 10k),
greedy-packed, chapter headings still force a new passage. If app perf work
raises the envelope, recalibrate BOTH caps together.

**get_started (PR #265):** self-driving onboarding — the tool returns the tool
cheat-sheet + the CANONICAL skills/*/SKILL.md bodies inline (read from disk,
no duplication) + self-install curl commands; public raw serving at
/app/api/agents/v1/skills (skills-fs.ts, traversal-guarded). GOTCHA: runtime
fs reads of skills/ are invisible to Vercel's file tracer — next.config
`outputFileTracingIncludes` must list skills/** for EVERY agents/v1 route that
reads them ([transport], skills, skills/[skill]/[...path]) or deployed
functions 404. Verify on preview by curling the skills index after deploy.

**Surface v2 (PR #269, supersedes the tool list above):** 12 tools —
get_started, save_passages (singular save_passage DROPPED — batch-of-1 is
equivalent), save_passages_from_urls, **list_collection** (unified typed read:
item_type list|article|passage, word_count/listen_minutes on passages;
`list_id` arg = a list's contents; REPLACED list_passages), get_passage,
list_lists, create_list, add/remove_passages_to/from_list, **rename_item**
(passage/list titles), **set_refined_markdown** (edits the refinement OVERLAY
only, never body_markdown; null reverts; refine_prompt_version 'agent'),
begin_import_session. GOTCHA that forced this: Collection queries exclude
in-list rows (`list_id is null`), so any agent read built on getSnippets goes
BLIND to content the moment it's organized into a List — agent reads must use
getListChildren/list_collection semantics, not the app's Collection queries.
Owner rulings: refined-markdown editing is safe (overlay, revertible); body
editing stays off the surface (destructive).
