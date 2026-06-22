import { NextResponse } from "next/server";
import { resolveBuildId } from "@/lib/version-check";

// Report the live deployment's build id so an open/returning client can detect it
// is running an older build and reload (see VersionWatch + version-check.ts).
// Must never be cached — a stale answer here would defeat the whole mechanism.
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(
    { buildId: resolveBuildId() },
    { headers: { "Cache-Control": "no-store, max-age=0" } }
  );
}

// freshness e2e: trivial follow-up build to verify /api/version reports a new deploy id
