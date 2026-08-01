"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { DEFAULT_SLOT, isVoiceSlot, type VoiceSlot } from "@/lib/tts-config";

// The signed-in user's chosen TTS voice, made available WHERE audio URLs are built —
// the reader/player + alignment + offline download. It's the synced source of truth
// (the `users.tts_voice` column); `setVoice` lets a Settings save reflect on THIS
// device immediately (before the DB round-trips to other devices).
//
// Sourced CLIENT-side (a one-time GET /api/profile on mount) rather than seeded from
// the server — deliberately, so the root layout does NOT do a blocking DB read on
// every page render (that added SSR latency to every route). Until the fetch
// resolves it's the default voice; the reader is opened by a tap well after mount,
// so the value is settled by the time it's needed. The value threads into TTS
// request URLs as `?voice=` (only when non-default — see snippet-audio).
//
// The fetch is gated on `signedIn` because this provider sits in the ROOT layout,
// which also wraps the signed-out shell (the login page). /api/profile is
// session-only, so an unauthenticated mount could only ever 401 — and apiFetch
// turns every non-2xx into a captured Sentry error, so the login page was the top
// error source in production while asking a question it already knew the answer to.
interface VoiceContextValue {
  voice: VoiceSlot;
  setVoice: (voice: VoiceSlot) => void;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

export function VoiceProvider({
  signedIn,
  children,
}: {
  signedIn: boolean;
  children: React.ReactNode;
}) {
  const [voice, setVoice] = useState<VoiceSlot>(DEFAULT_SLOT);

  // Hydrate the real voice once. VoiceProvider lives in the root layout, which stays
  // mounted across client navigations, so this runs once per full page load — not per
  // route change. Best-effort: any failure just leaves the default.
  useEffect(() => {
    // Signed out (login page / public routes): there is no profile to read.
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch("/api/profile");
        if (!res.ok) return;
        const { profile } = await res.json();
        if (!cancelled && isVoiceSlot(profile?.tts_voice)) setVoice(profile.tts_voice);
      } catch {
        /* leave the default */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  return <VoiceContext.Provider value={{ voice, setVoice }}>{children}</VoiceContext.Provider>;
}

// Read the current voice. Falls back to the default (a no-op setter) when rendered
// OUTSIDE the provider — so components/hooks that build audio URLs stay usable in
// isolation (unit tests, storybook) without wiring the provider.
export function useVoice(): VoiceContextValue {
  return useContext(VoiceContext) ?? { voice: DEFAULT_SLOT, setVoice: () => {} };
}
