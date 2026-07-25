# Atrium Agent Skills

User-facing [Agent Skills](https://platform.claude.com/docs/en/docs/agents-and-tools/agent-skills/overview)
that teach an AI assistant how to work with the **Atrium MCP connector**
(connect it once from Atrium → Settings → Connector). These are NOT the
internal dev-workflow skills in `.claude/skills/` — they ship to end users.

| Skill | What it does |
|---|---|
| `importing-passages` | Save text into Atrium: single/batch saves, raw-URL ingestion, and zero-context bulk import of books/long documents via an ephemeral import session. |
| `organizing-lists` | Group saved passages into named Lists: create, add, remove, inspect. |

## Installing

Mostly unnecessary: the connector's **`get_started` tool** returns these
guides inline, so any connected agent gets the playbook with zero setup — and
its output includes the self-install commands below. Install only for
persistence across conversations.

- **Self-serve:** the files are public at
  `/app/api/agents/v1/skills` (JSON index → raw file URLs) — an agent with
  file access can `curl` them into place itself.
- **Claude Code:** copy a skill folder into `~/.claude/skills/` (or a project's
  `.claude/skills/`).
- **claude.ai:** zip a skill folder and upload it under Settings → Capabilities
  → Skills.
- **Claude API:** upload via the [Skills API](https://platform.claude.com/docs/en/build-with-claude/skills-guide).

Each skill references the connector's tools by their qualified names
(`Atrium:save_passages`, …). The tool surface is defined in
`src/lib/mcp-tools.ts` (`registerAtriumTools`); `tests/unit/agent-skills.test.ts`
keeps these skills honest against it (frontmatter rules, tool-name drift,
script hygiene).
