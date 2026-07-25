import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { AGENT_TOOL_NAMES } from "@/lib/mcp-tools";

// User-facing Agent Skills (top-level skills/, NOT the internal .claude/skills)
// must follow Anthropic's authoring rules so they load on claude.ai / Claude
// Code / the API without edits, and must only reference MCP tools the Atrium
// connector actually registers.

const SKILLS_DIR = join(process.cwd(), "skills");

interface ParsedSkill {
  dir: string;
  name: string;
  description: string;
  body: string;
  raw: string;
}

function parseSkill(dir: string): ParsedSkill {
  const raw = readFileSync(join(SKILLS_DIR, dir, "SKILL.md"), "utf8");
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${dir}/SKILL.md has no YAML frontmatter`);
  const fm = m[1];
  const name = fm.match(/^name:\s*(.+)$/m)?.[1]?.trim() ?? "";
  const description =
    fm.match(/^description:\s*([\s\S]*?)(?=\n\w+:|$)/m)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  return { dir, name, description, body: m[2], raw };
}

function skillDirs(): string[] {
  if (!existsSync(SKILLS_DIR)) return [];
  return readdirSync(SKILLS_DIR).filter((d) =>
    statSync(join(SKILLS_DIR, d)).isDirectory()
  );
}

describe("skills/ — the user-facing Agent Skills that pair with the Atrium MCP", () => {
  it("ships the importing-passages and organizing-lists skills", () => {
    const dirs = skillDirs();
    expect(dirs).toContain("importing-passages");
    expect(dirs).toContain("organizing-lists");
  });

  it("every SKILL.md satisfies Anthropic's frontmatter rules", () => {
    const dirs = skillDirs();
    expect(dirs.length).toBeGreaterThan(0); // positive control for the loop below
    for (const dir of dirs) {
      const s = parseSkill(dir);
      // name: ≤64 chars, lowercase/numbers/hyphens, no reserved words, matches dir
      expect(s.name, `${dir}: name`).toMatch(/^[a-z0-9-]{1,64}$/);
      expect(s.name, `${dir}: reserved word`).not.toMatch(/anthropic|claude/);
      expect(s.name, `${dir}: name matches folder`).toBe(dir);
      // description: non-empty, ≤1024 chars, no XML tags, third person (no "I ...")
      expect(s.description.length, `${dir}: description length`).toBeGreaterThan(0);
      expect(s.description.length, `${dir}: description length`).toBeLessThanOrEqual(1024);
      expect(s.description, `${dir}: xml in description`).not.toMatch(/<[^>]+>/);
      // description should say when to use it (discovery guidance)
      expect(s.description, `${dir}: 'when to use' trigger`).toMatch(/use when/i);
      // body under 500 lines (progressive-disclosure budget)
      expect(s.body.split("\n").length, `${dir}: body lines`).toBeLessThan(500);
    }
  });

  it("references only MCP tools the Atrium connector registers, fully qualified", () => {
    for (const dir of skillDirs()) {
      const s = parseSkill(dir);
      // Every `Atrium:tool` mention must be a real registered tool.
      const mentions = [...s.raw.matchAll(/Atrium:([a-z_]+)/g)].map((m) => m[1]);
      expect(mentions.length, `${dir}: references Atrium tools`).toBeGreaterThan(0);
      for (const tool of mentions) {
        expect(AGENT_TOOL_NAMES, `${dir}: unknown tool ${tool}`).toContain(tool);
      }
      // The removed article-insert tool must not be referenced anywhere.
      expect(s.raw).not.toContain("save_link");
    }
  });

  it("relative file references inside each skill resolve (one level deep)", () => {
    for (const dir of skillDirs()) {
      const s = parseSkill(dir);
      const refs = [...s.body.matchAll(/\]\((?!https?:|#)([^)]+)\)/g)].map((m) => m[1]);
      for (const ref of refs) {
        expect(
          existsSync(join(SKILLS_DIR, dir, ref)),
          `${dir}: broken reference ${ref}`
        ).toBe(true);
      }
    }
  });

  it("the importing-passages split script is local-only (no network, no credentials)", () => {
    const script = join(SKILLS_DIR, "importing-passages", "scripts", "split_markdown.py");
    expect(existsSync(script), "split_markdown.py exists").toBe(true);
    const src = readFileSync(script, "utf8");
    // Positive control: it's a real python script.
    expect(src).toMatch(/def |import /);
    // The script's job is splitting on disk — Atrium writes go through the MCP
    // tools on the user's existing OAuth connection, never a script credential.
    expect(src).not.toMatch(/\b(requests|urllib|http\.client|socket|aiohttp)\b/);
    expect(src).not.toMatch(/Authorization|Bearer|token/i);
  });
});
