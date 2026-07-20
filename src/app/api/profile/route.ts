import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUserProfile, updateUserName, updateUserVoice } from "@/lib/db";
import { isVoiceSlot } from "@/lib/tts-config";
import { rateLimit } from "@/lib/rate-limit";
import { withLogging } from "@/lib/with-logging";

export const runtime = "nodejs";

export const GET = withLogging(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const profile = await getUserProfile(session.user.id);
  return NextResponse.json({ profile });
});

// Patch the user's editable profile — display name (Settings → Profile) and/or
// TTS voice (Settings → Text to speech). Both fields are optional so each Settings
// section can PATCH just its own field; at least one valid field is required.
export const PATCH = withLogging(async (req) => {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!rateLimit(`profile:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const hasName = typeof body.name === "string";
  const hasVoice = body.voice !== undefined;

  // Voice: trust ONLY the allowlist so a bad value can't reach synthesis / the
  // cache namespace.
  let voice: string | undefined;
  if (hasVoice) {
    if (!isVoiceSlot(body.voice)) {
      return NextResponse.json({ error: "Invalid voice" }, { status: 400 });
    }
    voice = body.voice;
  }

  let name: string | undefined;
  if (hasName) {
    const trimmed = (body.name as string).trim();
    if (!trimmed) {
      return NextResponse.json({ error: "Name is required" }, { status: 400 });
    }
    name = trimmed.slice(0, 100);
  }

  if (name === undefined && voice === undefined) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
  }

  if (name !== undefined) await updateUserName(session.user.id, name);
  if (voice !== undefined) await updateUserVoice(session.user.id, voice);

  return NextResponse.json({ ok: true, ...(name !== undefined && { name }), ...(voice !== undefined && { voice }) });
});
