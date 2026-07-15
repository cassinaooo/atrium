"use client";

import { useEffect, useState } from "react";
import {
  getReaderFontSize,
  setReaderFontSize,
  READER_FONT_ORDER,
  READER_FONT_LABELS,
  READER_FONT_SIZES,
  DEFAULT_READER_FONT_SIZE,
  type ReaderFontSize,
} from "@/lib/reader-font";
import { trackEvent } from "@/lib/telemetry";

// The DISPLAY section of Settings. Today it holds one on-device control — the
// reading-view font size — that scales the passage content (the `.prose` body).
//
// Row anatomy mirrors the Features/Notifications sections (title + description +
// control). Like the Links flag there's no OS permission to defer, so there's no
// Save button: choosing a size persists to localStorage immediately (no dialog),
// matching the "on-device only" intent. Persistence + CSS-var application live in
// src/lib/reader-font.ts; the boot applier keeps every reading surface in sync.
export default function DisplaySettings() {
  // Start on the default so SSR and the first client render agree (localStorage
  // can't be read during render); the stored value is read on mount.
  const [size, setSize] = useState<ReaderFontSize>(DEFAULT_READER_FONT_SIZE);

  useEffect(() => {
    // Wrapped in a function (not a bare setState) to satisfy
    // react-hooks/set-state-in-effect, mirroring the other Settings sections.
    const load = () => setSize(getReaderFontSize());
    load();
  }, []);

  function choose(next: ReaderFontSize) {
    if (next === size) return;
    setSize(next);
    setReaderFontSize(next);
    trackEvent("settings.changed", { setting: "display" });
  }

  return (
    <div
      data-testid="display-settings"
      style={{ display: "flex", flexDirection: "column", gap: 16, padding: 15 }}
    >
      <div
        data-testid="display-type-font-size"
        style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}
      >
        <div style={{ minWidth: 0 }}>
          <p style={{ fontSize: 15, fontFamily: "var(--font-display)", color: "var(--ink)" }}>
            Text size
          </p>
          <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
            Font size for reading a passage
          </p>
        </div>
        <div
          className="seg"
          role="radiogroup"
          aria-label="Reading text size"
          data-testid="font-size-control"
        >
          {READER_FONT_ORDER.map((step) => {
            const active = size === step;
            return (
              <button
                key={step}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${READER_FONT_LABELS[step]} (${READER_FONT_SIZES[step]} pixels)`}
                data-testid={`font-size-${step}`}
                data-active={active}
                className="seg-btn"
                onClick={() => choose(step)}
              >
                {READER_FONT_LABELS[step]}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
