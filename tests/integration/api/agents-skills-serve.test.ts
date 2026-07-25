import { describe, it, expect, vi } from "vitest";

// Public raw-file serving of the user-facing Agent Skills, so an agent with
// file access (Claude Code) can install them into ~/.claude/skills by itself,
// straight from the get_started guide. Docs-only content — no auth, no DB.

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { GET as indexGET } from "@/app/api/agents/v1/skills/route";
import { GET as fileGET } from "@/app/api/agents/v1/skills/[skill]/[...path]/route";

const req = (url: string) => new Request(`http://localhost:3000${url}`);
const CTX = { params: Promise.resolve({}) };
// The [...path] catch-all yields string[] params, which withLogging's
// RouteContext types as Record<string, string> — cast like the route does.
const fileCtx = (skill: string, path: string[]) =>
  ({ params: Promise.resolve({ skill, path }) }) as unknown as Parameters<
    typeof fileGET
  >[1];

describe("GET /api/agents/v1/skills (index)", () => {
  it("lists both skills with their files and fetchable URLs", async () => {
    const res = await indexGET(req("/api/agents/v1/skills"), CTX);
    expect(res.status).toBe(200);
    const body = await res.json();
    const names = body.skills.map((s: { name: string }) => s.name).sort();
    expect(names).toEqual(["importing-passages", "organizing-lists"]);
    const importing = body.skills.find(
      (s: { name: string }) => s.name === "importing-passages"
    );
    const paths = importing.files.map((f: { path: string }) => f.path);
    expect(paths).toContain("SKILL.md");
    expect(paths).toContain("scripts/split_markdown.py");
    // Every file entry carries an absolute URL an agent can curl.
    for (const f of importing.files) {
      expect(f.url).toMatch(/^https?:\/\/.+\/api\/agents\/v1\/skills\//);
    }
  });
});

describe("GET /api/agents/v1/skills/[skill]/[...path]", () => {
  it("serves SKILL.md as markdown text", async () => {
    const res = await fileGET(
      req("/api/agents/v1/skills/importing-passages/SKILL.md"),
      fileCtx("importing-passages", ["SKILL.md"])
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/markdown/);
    const text = await res.text();
    expect(text).toContain("name: importing-passages");
  });

  it("serves the python script", async () => {
    const res = await fileGET(
      req("/app/api/agents/v1/skills/importing-passages/scripts/split_markdown.py"),
      fileCtx("importing-passages", ["scripts", "split_markdown.py"])
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("DEFAULT_MAX_PARAGRAPHS");
  });

  it("404s an unknown skill and an unknown file", async () => {
    const a = await fileGET(
      req("/api/agents/v1/skills/nope/SKILL.md"),
      fileCtx("nope", ["SKILL.md"])
    );
    expect(a.status).toBe(404);
    const b = await fileGET(
      req("/api/agents/v1/skills/importing-passages/nope.md"),
      fileCtx("importing-passages", ["nope.md"])
    );
    expect(b.status).toBe(404);
  });

  it("rejects path traversal", async () => {
    for (const parts of [
      ["..", "..", "package.json"],
      ["..", "organizing-lists", "SKILL.md"],
      ["scripts", "..", "..", "..", "src", "auth.ts"],
    ]) {
      const res = await fileGET(
        req(`/api/agents/v1/skills/importing-passages/${parts.join("/")}`),
        fileCtx("importing-passages", parts)
      );
      expect(res.status, parts.join("/")).toBe(404);
    }
    // Traversal in the skill segment too.
    const res = await fileGET(
      req("/api/agents/v1/skills/../src/SKILL.md"),
      fileCtx("../src", ["SKILL.md"])
    );
    expect(res.status).toBe(404);
  });
});
