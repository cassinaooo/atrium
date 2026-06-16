"use client";

import { useEffect, useState } from "react";

// THROWAWAY dev tool — a floating panel to tweak the Atrium `:root` colour tokens
// live and read off the hex codes. Collapses to a small swatch button so it can
// be dismissed to view the screen and pulled back as needed. Remove once the
// palette is dialled in. Persists nothing of consequence (just open/closed +
// in-session overrides on the live document).
const TOKENS: { var: string; label: string }[] = [
  { var: "--paper", label: "Paper (bg)" },
  { var: "--surface", label: "Surface" },
  { var: "--surface-2", label: "Surface 2" },
  { var: "--ink", label: "Ink (text)" },
  { var: "--ink-soft", label: "Ink soft" },
  { var: "--muted", label: "Muted" },
  { var: "--accent", label: "Accent (bronze)" },
  { var: "--accent-soft", label: "Accent soft" },
  { var: "--danger", label: "Danger" },
  { var: "--rule", label: "Rule (divider)" },
];

// color inputs need a #rrggbb — normalise whatever the computed token is
// (#rgb, #rrggbb, or rgb()/rgba()) into one, so the native picker always opens
// at the actual current colour rather than falling back to black.
function toHex(value: string): string | null {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) {
    return "#" + v.slice(1).split("").map((c) => c + c).join("").toLowerCase();
  }
  const m = v.match(/^rgba?\(([^)]+)\)/i);
  if (m) {
    const [r, g, b] = m[1].split(",").map((s) => parseInt(s.trim(), 10));
    if ([r, g, b].every((n) => Number.isFinite(n))) {
      return "#" + [r, g, b].map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0")).join("");
    }
  }
  return null;
}

function readVar(name: string): string {
  if (typeof window === "undefined") return "#000000";
  // Reads the CURRENT applied value — including a live setProperty override — so
  // re-opening the picker starts from the colour already selected.
  return toHex(getComputedStyle(document.documentElement).getPropertyValue(name)) ?? "#000000";
}

export default function ColorLab() {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});

  // Seed from the live computed values once mounted (client-only).
  useEffect(() => {
    // Client-only post-mount seed from the live computed token values (the
    // server can't read getComputedStyle); a one-shot setState here is correct.
    const seed: Record<string, string> = {};
    for (const t of TOKENS) seed[t.var] = readVar(t.var);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValues(seed);
    setOpen(localStorage.getItem("colorlab-open") === "1");
  }, []);

  function set(name: string, value: string) {
    document.documentElement.style.setProperty(name, value);
    setValues((v) => ({ ...v, [name]: value }));
  }

  function toggle(next: boolean) {
    setOpen(next);
    try {
      localStorage.setItem("colorlab-open", next ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  function copyAll() {
    const text = TOKENS.map((t) => `${t.var}: ${values[t.var] ?? readVar(t.var)};`).join("\n");
    navigator.clipboard?.writeText(text).catch(() => {});
  }

  function reset() {
    for (const t of TOKENS) document.documentElement.style.removeProperty(t.var);
    const seed: Record<string, string> = {};
    for (const t of TOKENS) seed[t.var] = readVar(t.var);
    setValues(seed);
  }

  if (!open) {
    return (
      <button
        type="button"
        aria-label="Open colour lab"
        onClick={() => toggle(true)}
        style={{
          position: "fixed",
          left: 12,
          bottom: "calc(84px + env(safe-area-inset-bottom))",
          zIndex: 9999,
          width: 34,
          height: 34,
          borderRadius: 8,
          border: "1px solid rgba(0,0,0,0.2)",
          background: values["--accent"] ?? "#8c631c",
          color: "#fff",
          fontSize: 15,
          boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
        }}
      >
        🎨
      </button>
    );
  }

  return (
    <div
      style={{
        position: "fixed",
        left: 12,
        bottom: "calc(84px + env(safe-area-inset-bottom))",
        zIndex: 9999,
        width: 248,
        maxHeight: "60vh",
        overflowY: "auto",
        background: "#ffffff",
        color: "#111",
        border: "1px solid rgba(0,0,0,0.2)",
        borderRadius: 10,
        boxShadow: "0 10px 34px rgba(0,0,0,0.3)",
        padding: 12,
        fontFamily: "system-ui, sans-serif",
        fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <strong style={{ fontSize: 12 }}>Colour lab</strong>
        <button type="button" onClick={() => toggle(false)} aria-label="Dismiss" style={{ fontSize: 16, lineHeight: 1, padding: "0 4px" }}>
          ×
        </button>
      </div>
      {TOKENS.map((t) => (
        <label key={t.var} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
          <input
            type="color"
            value={values[t.var] ?? "#000000"}
            // Re-sync to the live applied value the instant the swatch is opened,
            // so the picker (and its "Custom" spectrum) starts from the currently
            // selected colour, not a stale/black default.
            onFocus={() => setValues((v) => ({ ...v, [t.var]: readVar(t.var) }))}
            onChange={(e) => set(t.var, e.target.value)}
            style={{ width: 28, height: 22, padding: 0, border: "none", background: "none" }}
          />
          <span style={{ flex: 1 }}>{t.label}</span>
          <code style={{ fontSize: 11, color: "#555" }}>{values[t.var] ?? ""}</code>
        </label>
      ))}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button type="button" onClick={copyAll} style={{ flex: 1, padding: "6px 8px", border: "1px solid #ccc", borderRadius: 6, background: "#f7f7f7" }}>
          Copy hex
        </button>
        <button type="button" onClick={reset} style={{ padding: "6px 8px", border: "1px solid #ccc", borderRadius: 6, background: "#f7f7f7" }}>
          Reset
        </button>
      </div>
    </div>
  );
}
