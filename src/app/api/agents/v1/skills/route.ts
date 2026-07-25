// Public index of the user-facing Agent Skills (docs-only content, no auth):
// lets the get_started guide hand an agent absolute URLs it can fetch to
// self-install the skills (e.g. into ~/.claude/skills from Claude Code).

import { NextResponse } from "next/server";
import { listSkills } from "@/lib/skills-fs";
import { issuerOrigin } from "@/lib/issuer-origin";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async () => {
  const origin = issuerOrigin();
  const skills = (await listSkills()).map((s) => ({
    name: s.name,
    files: s.files.map((f) => ({
      path: f.path,
      url: `${origin}/app/api/agents/v1/skills/${s.name}/${f.path}`,
    })),
  }));
  return NextResponse.json({ skills });
});
