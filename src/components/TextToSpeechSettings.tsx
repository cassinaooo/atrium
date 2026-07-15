"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { useVoice } from "@/context/VoiceProvider";
import { VOICE_OPTIONS, type TtsVoice } from "@/lib/tts-config";

// The "Text to speech" section of Settings: pick the voice used to read passages
// aloud. Unlike the on-device display/speed prefs, this one is SERVER-persisted
// (PATCH /api/profile → users.tts_voice) so it syncs across the user's devices.
//
// Persist-on-select (no separate Save): a two-choice control reads best when the
// tap IS the commit. The choice is applied optimistically to the shared Voice
// context so the reader/player pick it up immediately on THIS device; a failed
// save reverts the selection + surfaces an error.
export default function TextToSpeechSettings({ initialVoice }: { initialVoice: TtsVoice }) {
  const { setVoice } = useVoice();
  const [selected, setSelected] = useState<TtsVoice>(initialVoice);
  const [saving, setSaving] = useState<TtsVoice | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(voice: TtsVoice) {
    if (voice === selected || saving) return;
    const prev = selected;
    setSelected(voice); // optimistic
    setVoice(voice); // reflect on this device immediately
    setSaving(voice);
    setSaved(false);
    setError(null);
    try {
      const res = await apiFetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice }),
      });
      if (!res.ok) throw new Error("save failed");
      setSaved(true);
      trackEvent("settings.changed", { setting: "voice" });
    } catch {
      setSelected(prev); // revert
      setVoice(prev);
      setError("Couldn't save — try again.");
    } finally {
      setSaving(null);
    }
  }

  return (
    <div
      data-testid="tts-settings"
      style={{ display: "flex", flexDirection: "column", gap: 12, padding: 15 }}
    >
      <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
        The voice used to read passages aloud. Syncs across your devices.
      </p>
      <div
        role="radiogroup"
        aria-label="Text to speech voice"
        style={{ display: "flex", gap: 10 }}
      >
        {VOICE_OPTIONS.map((opt) => {
          const active = selected === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`tts-voice-${opt.id}`}
              data-active={active}
              onClick={() => choose(opt.id)}
              disabled={saving !== null}
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                gap: 2,
                padding: "12px 14px",
                borderRadius: 12,
                border: `1.5px solid ${active ? "var(--accent)" : "var(--line)"}`,
                background: active ? "var(--accent-wash, var(--surface-2))" : "transparent",
                color: "var(--ink)",
                cursor: saving ? "default" : "pointer",
                textAlign: "left",
              }}
            >
              <span style={{ fontSize: 12, color: "var(--muted)" }}>{opt.gender}</span>
              <span style={{ fontSize: 15, fontFamily: "var(--font-display)" }}>{opt.label}</span>
            </button>
          );
        })}
      </div>
      <div style={{ minHeight: 18 }}>
        {saved && (
          <span role="status" data-testid="tts-saved" style={{ fontSize: 13, color: "var(--accent)" }}>
            Saved
          </span>
        )}
        {error && (
          <span role="alert" data-testid="tts-error" style={{ fontSize: 13, color: "var(--danger)" }}>
            {error}
          </span>
        )}
      </div>
    </div>
  );
}
