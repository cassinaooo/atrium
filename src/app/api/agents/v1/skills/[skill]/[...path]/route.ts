// Raw skill-file serving (public, read-only, traversal-guarded in skills-fs).

import { NextResponse } from "next/server";
import { readSkillFile, skillFileContentType } from "@/lib/skills-fs";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging<{ skill: string; path: string[] }>(async (_req, ctx) => {
  const { skill, path: segments } = await ctx.params;
  const content = await readSkillFile(skill, segments ?? []);
  if (content === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return new NextResponse(content, {
    headers: {
      "Content-Type": skillFileContentType(segments[segments.length - 1] ?? ""),
      // Docs change only on deploy; let CDNs hold them briefly.
      "Cache-Control": "public, max-age=300",
    },
  });
});
