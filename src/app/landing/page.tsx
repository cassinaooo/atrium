"use client";

import React from "react";
import Link from "next/link";
import { Play } from "@/app/_components/icons";
import { brand } from "@/app/_components/brand";

export default function Landing() {
  return (
    <div className="landing">
      <div className="landing-hero">
        <div className="wordmark" style={{ fontSize: 15 }}>{brand.name}</div>
        <h1 className="landing-tag">
          Save it.
          <br />
          Hear it.
        </h1>
        <p style={{ color: "var(--ink-soft)", fontSize: 16, lineHeight: 1.6, maxWidth: 360 }}>
          No decoration. Paste a link or a block of text; GALLEY reads it aloud and
          highlights every word as it goes. That’s it.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 28, maxWidth: 340 }}>
          <Link href="/login" className="btn btn-brass btn-lg btn-block">
            <Play className="" /> Start
          </Link>
          <Link href="/" className="btn btn-ghost btn-lg btn-block">
            Demo index
          </Link>
        </div>

        <div style={{ display: "flex", gap: 22, marginTop: 44, flexWrap: "wrap" }}>
          {[
            ["LISTEN-FIRST", "Every link and text becomes audio, highlighted word by word."],
            ["FAITHFUL REFINE", "Cleans pasted text for the ear. Author's words, untouched."],
            ["QUIET SHARE", "Send a text to a friend. It waits 30 days. Then it's gone."],
          ].map(([h, b]) => (
            <div key={h} style={{ flex: "1 1 140px", minWidth: 140 }}>
              <div style={{ fontFamily: "var(--font-display)", fontWeight: 600, color: "var(--accent)", fontSize: 14 }}>{h}</div>
              <div style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 5, lineHeight: 1.5 }}>{b}</div>
            </div>
          ))}
        </div>
      </div>
      <footer style={{ padding: "18px 26px", borderTop: "1px solid var(--rule)", color: "var(--muted)", fontSize: 11, letterSpacing: "0.04em" }}>
        {brand.name} · a reading-room prototype
      </footer>
    </div>
  );
}
