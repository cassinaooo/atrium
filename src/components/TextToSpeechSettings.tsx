"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { useVoice } from "@/context/VoiceProvider";
import { VOICE_SLOTS, type VoiceSlot } from "@/lib/tts-config";

// The "Text to speech" section of Settings: pick the Male/Female voice used to read
// passages aloud. The concrete voiceName is NOT shown to customers — the stored value
// is a model-independent SLOT (users.tts_voice), and the server maps (the user's model,
// slot) → the actual Vertex voice. Server-persisted so it syncs across devices.
//
// Persist-on-select (no separate Save): a two-choice control reads best when the tap IS
// the commit. Applied optimistically to the shared Voice context so the reader/player
// pick it up immediately on THIS device; a failed save reverts + surfaces an error.
export default function TextToSpeechSettings({ initialSlot }: { initialSlot: VoiceSlot }) {
  const { setVoice } = useVoice();
  const [selected, setSelected] = useState<VoiceSlot>(initialSlot);
  const [saving, setSaving] = useState<VoiceSlot | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(slot: VoiceSlot) {
    if (slot === selected || saving) return;
    const prev = selected;
    setSelected(slot); // optimistic
    setVoice(slot); // reflect on this device immediately
    setSaving(slot);
    setSaved(false);
    setError(null);
    try {
      const res = await apiFetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice: slot }),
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
        {VOICE_SLOTS.map((opt) => {
          const active = selected === opt.slot;
          return (
            <button
              key={opt.slot}
              type="button"
              role="radio"
              aria-checked={active}
              data-testid={`tts-voice-${opt.slot}`}
              data-active={active}
              onClick={() => choose(opt.slot)}
              disabled={saving !== null}
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "14px 14px",
                borderRadius: 12,
                border: `1.5px solid ${active ? "var(--accent)" : "var(--line)"}`,
                background: active ? "var(--accent-wash, var(--surface-2))" : "transparent",
                color: "var(--ink)",
                cursor: saving ? "default" : "pointer",
                fontSize: 15,
                fontFamily: "var(--font-display)",
              }}
            >
              {opt.label}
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
