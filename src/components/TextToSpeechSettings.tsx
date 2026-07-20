"use client";

import { useRef, useState } from "react";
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
//
// Tapping ALSO plays a ~5s spoken SAMPLE of that voice (so the name-less Male/Female
// choice is audible): the fixed sample line is synthesized by the SAME content-addressed
// preview-TTS route the reader uses, keyed on (the user's model, slot) — so it caches
// after the first synth ever and every later tap is instant. Best-effort: a failed sample
// never blocks the selection.
const SAMPLE_TEXT: Record<VoiceSlot, string> = {
  male: "This is the Male voice of Atrium. It will be used to read your passages aloud.",
  female: "This is the Female voice of Atrium. It will be used to read your passages aloud.",
};

export default function TextToSpeechSettings({ initialSlot }: { initialSlot: VoiceSlot }) {
  const { setVoice } = useVoice();
  const [selected, setSelected] = useState<VoiceSlot>(initialSlot);
  const [saving, setSaving] = useState<VoiceSlot | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampling, setSampling] = useState<VoiceSlot | null>(null);
  // The current sample <audio> + its object URL, so a new tap stops the previous one.
  const sampleRef = useRef<{ audio: HTMLAudioElement; url: string } | null>(null);

  function stopSample() {
    const cur = sampleRef.current;
    if (cur) {
      cur.audio.pause();
      URL.revokeObjectURL(cur.url);
      sampleRef.current = null;
    }
  }

  // Persist the slot (only when it changed). Optimistic; reverts on failure.
  async function persist(slot: VoiceSlot) {
    if (slot === selected || saving) return;
    const prev = selected;
    setSelected(slot);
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

  // Play a short spoken sample of the slot's voice. Best-effort; never throws.
  async function playSample(slot: VoiceSlot) {
    stopSample();
    setSampling(slot);
    try {
      // ?stream=1&buffered=1 → a complete, directly-playable audio/mp4 body (no MSE).
      // The user's MODEL is resolved server-side; ?voice carries the slot.
      const res = await apiFetch(`/api/tts/preview?stream=1&buffered=1&voice=${slot}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: SAMPLE_TEXT[slot] }),
      });
      if (!res.ok) throw new Error(`sample ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const audio = new Audio(url);
      sampleRef.current = { audio, url };
      const done = () => {
        if (sampleRef.current?.audio === audio) {
          URL.revokeObjectURL(url);
          sampleRef.current = null;
        }
        setSampling((s) => (s === slot ? null : s));
      };
      audio.addEventListener("ended", done);
      audio.addEventListener("error", done);
      await audio.play();
    } catch {
      setSampling((s) => (s === slot ? null : s));
    }
  }

  function onTap(slot: VoiceSlot) {
    void persist(slot); // save if changed (guarded)
    void playSample(slot); // always audition
  }

  return (
    <div
      data-testid="tts-settings"
      style={{ display: "flex", flexDirection: "column", gap: 12, padding: 15 }}
    >
      <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
        The voice used to read passages aloud. Tap to hear a sample. Syncs across your devices.
      </p>
      <div
        role="radiogroup"
        aria-label="Text to speech voice"
        style={{ display: "flex", gap: 10 }}
      >
        {VOICE_SLOTS.map((opt) => {
          const active = selected === opt.slot;
          const isSampling = sampling === opt.slot;
          return (
            <button
              key={opt.slot}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`${opt.label} voice — tap to hear a sample`}
              data-testid={`tts-voice-${opt.slot}`}
              data-active={active}
              data-sampling={isSampling}
              onClick={() => onTap(opt.slot)}
              disabled={saving !== null}
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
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
              {/* Own element so exact-text queries (Male/Female) match despite the glyph. */}
              <span>{opt.label}</span>
              {/* Speaker glyph fills while the sample is playing. */}
              <span aria-hidden style={{ fontSize: 13, opacity: isSampling ? 1 : 0.45 }}>
                {isSampling ? "🔊" : "🔈"}
              </span>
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
