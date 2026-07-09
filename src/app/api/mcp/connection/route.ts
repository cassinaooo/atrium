// Settings-facing connector status + disconnect (session-authed, same-origin).
// NOT part of the MCP/OAuth surface — this is the app UI asking "am I connected?"
// and "disconnect everything". See src/components/MCPSettings.tsx.

import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { withLogging } from "@/lib/with-logging";
import {
  getMcpConnectionStatus,
  revokeMcpConnections,
} from "@/lib/mcp-connection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await getMcpConnectionStatus(session.user.id));
});

export const DELETE = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const removed = await revokeMcpConnections(session.user.id);
  return NextResponse.json({ ok: true, removed });
});
