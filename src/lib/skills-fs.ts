// Read-only filesystem seam for the user-facing Agent Skills (top-level
// skills/). The skill files are served publicly (docs-only content) so agents
// with file access can self-install them, and the get_started MCP tool inlines
// the SKILL.md bodies. skills/ must be listed in next.config.ts
// outputFileTracingIncludes for the agents/v1 routes, or the files won't exist
// in the deployed serverless bundle.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const SKILLS_ROOT = path.join(process.cwd(), "skills");

// Skill dirs are kebab-case (Anthropic's name rule); file segments are plain
// names — both checked BEFORE any path resolution, then containment-checked
// after, so traversal can't escape skills/.
const SKILL_RE = /^[a-z0-9-]+$/;
const SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

export interface SkillFileIndex {
  name: string;
  files: { path: string }[];
}

async function walk(dir: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await walk(path.join(dir, e.name), rel)));
    else out.push(rel);
  }
  return out;
}

// Every directory under skills/ that has a SKILL.md, with its file listing.
export async function listSkills(): Promise<SkillFileIndex[]> {
  const entries = await readdir(SKILLS_ROOT, { withFileTypes: true });
  const skills: SkillFileIndex[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || !SKILL_RE.test(e.name)) continue;
    const files = await walk(path.join(SKILLS_ROOT, e.name));
    if (!files.includes("SKILL.md")) continue;
    skills.push({ name: e.name, files: files.sort().map((p) => ({ path: p })) });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

// Returns the file's text, or null for anything invalid/missing — the route
// maps null to a 404 without distinguishing "bad path" from "no such file"
// (never leaks filesystem detail).
export async function readSkillFile(
  skill: string,
  segments: string[]
): Promise<string | null> {
  if (!SKILL_RE.test(skill)) return null;
  if (segments.length === 0 || !segments.every((s) => SEGMENT_RE.test(s) && s !== "." && s !== ".."))
    return null;

  const resolved = path.resolve(SKILLS_ROOT, skill, ...segments);
  if (!resolved.startsWith(SKILLS_ROOT + path.sep)) return null;

  try {
    return await readFile(resolved, "utf8");
  } catch {
    return null;
  }
}

export function skillFileContentType(filePath: string): string {
  if (filePath.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (filePath.endsWith(".py")) return "text/x-python; charset=utf-8";
  return "text/plain; charset=utf-8";
}
