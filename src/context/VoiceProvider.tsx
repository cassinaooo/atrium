"use client";

import React, { createContext, useContext, useState } from "react";
import { DEFAULT_VOICE, type TtsVoice } from "@/lib/tts-config";

// The signed-in user's chosen TTS voice, seeded server-side from their row (root
// layout → getUserProfile) so it's available WHERE audio URLs are built — the
// reader/player + alignment + offline download. It's the synced source of truth
// (see the `users.tts_voice` column); `setVoice` lets a Settings save reflect on
// THIS device immediately (before the DB round-trips to other devices).
//
// The value is threaded into TTS request URLs as `?voice=` (only when it differs
// from the default, so default-voice URLs stay byte-identical — see snippet-audio).
interface VoiceContextValue {
  voice: TtsVoice;
  setVoice: (voice: TtsVoice) => void;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

export function VoiceProvider({
  initialVoice,
  children,
}: {
  initialVoice: TtsVoice;
  children: React.ReactNode;
}) {
  const [voice, setVoice] = useState<TtsVoice>(initialVoice);
  return <VoiceContext.Provider value={{ voice, setVoice }}>{children}</VoiceContext.Provider>;
}

// Read the current voice. Falls back to the default (a no-op setter) when rendered
// OUTSIDE the provider — so components/hooks that build audio URLs stay usable in
// isolation (unit tests, storybook) without wiring the provider, and simply behave
// as the default voice.
export function useVoice(): VoiceContextValue {
  return useContext(VoiceContext) ?? { voice: DEFAULT_VOICE, setVoice: () => {} };
}
