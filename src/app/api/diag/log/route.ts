import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { logger } from "@/lib/logger";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

// ⚠️ TEMPORARY — bug-discovery diagnostics only.
// A client beacon sink for editor action trails (see SnippetEditor's logAction).
// `withLogging` already records the request body, and we emit an explicit
// `diag.action` line so the trail is greppable in Vercel logs
// (`vercel logs <url> --json | jq 'select(.event=="diag.action")'`).
//
// This route + its callers are meant to be removed once the paste-pipeline bug
// (drop-cap first-letter split + leaked <style> CSS) is understood. It captures
// only metadata + a short preview — the FULL pasted HTML is persisted verbatim
// as the snippet's raw_html on Save, which is the real artifact to inspect.
export const POST = withLogging(async (req) => {
  const session = await auth();
  const userId = session?.user?.id ?? null;

  let payload: unknown = null;
  try {
    payload = await req.clone().json();
  } catch {
    /* non-JSON beacon — withLogging still logged the raw body */
  }

  const { event, data } =
    (payload as { event?: string; data?: Record<string, unknown> }) ?? {};
  logger.info("diag.action", { userId, event: event ?? "unknown", ...(data ?? {}) });

  // 204: the client fires this best-effort and ignores the result.
  return new NextResponse(null, { status: 204 });
});
