"use client";

import { useEffect, useState } from "react";

// THROWAWAY dev tool — a floating panel to tweak the Atrium `:root` colour tokens
// live and read off the hex codes. Uses its OWN H/S/L sliders + hex field (not the
// native <input type="color">, whose "Custom" tab opens at black instead of the
// current colour) so the picker always STARTS from the selected colour. Collapses
// to a swatch button so it can be dismissed and pulled back. Remove once the
// palette is finalised.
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

// ---- colour conversions -----------------------------------------------------
function toHex(value: string): string | null {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return "#" + v.slice(1).split("").map((c) => c + c).join("").toLowerCase();
  const m = v.match(/^rgba?\(([^)]+)\)/i);
  if (m) {
    const [r, g, b] = m[1].split(",").map((s) => parseInt(s.trim(), 10));
    if ([r, g, b].every(Number.isFinite)) return rgbToHex(r, g, b);
  }
  return null;
}
function rgbToHex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0")).join("");
}
function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return { h: 0, s: 0, l: 0 };
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const mm = l - c / 2;
  let [r, g, b] = [0, 0, 0];
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + mm) * 255, (g + mm) * 255, (b + mm) * 255);
}

function readVar(name: string): string {
  if (typeof window === "undefined") return "#000000";
  return toHex(getComputedStyle(document.documentElement).getPropertyValue(name)) ?? "#000000";
}

export default function ColorLab() {
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [active, setActive] = useState<string>(TOKENS[0].var);

  useEffect(() => {
    const seed: Record<string, string> = {};
    for (const t of TOKENS) seed[t.var] = readVar(t.var);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValues(seed);
    setOpen(localStorage.getItem("colorlab-open") === "1");
  }, []);

  function set(name: string, hex: string) {
    document.documentElement.style.setProperty(name, hex);
    setValues((v) => ({ ...v, [name]: hex }));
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
    navigator.clipboard?.writeText(TOKENS.map((t) => `${t.var}: ${values[t.var] ?? readVar(t.var)};`).join("\n")).catch(() => {});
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
          position: "fixed", left: 12, bottom: "calc(84px + env(safe-area-inset-bottom))", zIndex: 9999,
          width: 34, height: 34, borderRadius: 8, border: "1px solid rgba(0,0,0,0.2)",
          background: values["--accent"] ?? "#8c631c", color: "#fff", fontSize: 15,
          boxShadow: "0 4px 14px rgba(0,0,0,0.25)",
        }}
      >
        🎨
      </button>
    );
  }

  const cur = values[active] ?? "#000000";
  const hsl = hexToHsl(cur);
  const setHsl = (p: Partial<{ h: number; s: number; l: number }>) =>
    set(active, hslToHex(p.h ?? hsl.h, p.s ?? hsl.s, p.l ?? hsl.l));

  const slider = (label: string, val: number, max: number, on: (n: number) => void, track: string) => (
    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 11 }}>
      <span style={{ width: 14, color: "#555" }}>{label}</span>
      <input type="range" min={0} max={max} value={val} onChange={(e) => on(Number(e.target.value))} style={{ flex: 1, accentColor: "#333", background: track }} />
      <code style={{ width: 28, textAlign: "right", color: "#555" }}>{val}</code>
    </label>
  );

  return (
    <div
      style={{
        position: "fixed", left: 12, bottom: "calc(84px + env(safe-area-inset-bottom))", zIndex: 9999,
        width: 252, maxHeight: "72vh", overflowY: "auto", background: "#fff", color: "#111",
        border: "1px solid rgba(0,0,0,0.2)", borderRadius: 10, boxShadow: "0 10px 34px rgba(0,0,0,0.3)",
        padding: 12, fontFamily: "system-ui, sans-serif", fontSize: 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <strong>Colour lab</strong>
        <button type="button" onClick={() => toggle(false)} aria-label="Dismiss" style={{ fontSize: 16, lineHeight: 1, padding: "0 4px" }}>×</button>
      </div>

      {/* token list — click a row to edit it */}
      <div style={{ display: "flex", flexDirection: "column", gap: 2, marginBottom: 10 }}>
        {TOKENS.map((t) => (
          <button
            key={t.var}
            type="button"
            onClick={() => setActive(t.var)}
            style={{
              display: "flex", alignItems: "center", gap: 8, padding: "3px 4px", borderRadius: 6, textAlign: "left",
              background: active === t.var ? "#eee" : "transparent", border: "none", cursor: "pointer",
            }}
          >
            <span style={{ width: 20, height: 16, borderRadius: 3, border: "1px solid rgba(0,0,0,0.2)", background: values[t.var] ?? "#000" }} />
            <span style={{ flex: 1 }}>{t.label}</span>
            <code style={{ fontSize: 11, color: "#555" }}>{values[t.var] ?? ""}</code>
          </button>
        ))}
      </div>

      {/* picker for the active token — sliders + hex START from its current value */}
      <div style={{ borderTop: "1px solid #eee", paddingTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 40, height: 24, borderRadius: 4, border: "1px solid rgba(0,0,0,0.2)", background: cur }} />
          <input
            type="text"
            value={cur}
            onChange={(e) => {
              const hx = toHex(e.target.value);
              if (hx) set(active, hx);
              else setValues((v) => ({ ...v, [active]: e.target.value }));
            }}
            spellCheck={false}
            style={{ flex: 1, fontFamily: "monospace", fontSize: 13, padding: "4px 6px", border: "1px solid #ccc", borderRadius: 6 }}
          />
        </div>
        {slider("H", hsl.h, 360, (h) => setHsl({ h }), "linear-gradient(90deg,red,#ff0,#0f0,#0ff,#00f,#f0f,red)")}
        {slider("S", hsl.s, 100, (s) => setHsl({ s }), `linear-gradient(90deg,${hslToHex(hsl.h, 0, hsl.l)},${hslToHex(hsl.h, 100, hsl.l)})`)}
        {slider("L", hsl.l, 100, (l) => setHsl({ l }), `linear-gradient(90deg,#000,${hslToHex(hsl.h, hsl.s, 50)},#fff)`)}
      </div>

      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button type="button" onClick={copyAll} style={{ flex: 1, padding: "6px 8px", border: "1px solid #ccc", borderRadius: 6, background: "#f7f7f7" }}>Copy hex</button>
        <button type="button" onClick={reset} style={{ padding: "6px 8px", border: "1px solid #ccc", borderRadius: 6, background: "#f7f7f7" }}>Reset</button>
      </div>
    </div>
  );
}
