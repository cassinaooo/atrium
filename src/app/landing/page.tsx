"use client";

import React from "react";
import Link from "next/link";
import { Play } from "@/app/_components/icons";

export default function Landing() {
  return (
    <div className="landing">
      <div className="landing-hero">
        <div className="wordmark" style={{ fontSize: 16 }}>Lectern</div>
        <h1 className="landing-tag">
          A reading room
          <br />
          that reads to you.
        </h1>
        <p style={{ color: "var(--ink-soft)", fontSize: 16, lineHeight: 1.6, maxWidth: 360 }}>
          Save the articles and passages you mean to get to. Then settle in — and let the room read
          them aloud, sentence by sentence, in a calm voice.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 28, maxWidth: 340 }}>
          <Link href="/login" className="btn btn-brass btn-lg btn-block">
            <Play className="" /> Enter the reading room
          </Link>
          <Link href="/" className="btn btn-ghost btn-lg btn-block">
            See a demo shelf
          </Link>
        </div>

        <div style={{ display: "flex", gap: 22, marginTop: 40, flexWrap: "wrap" }}>
          {[
            ["Listen-first", "Every link and passage becomes audio with the words lit as they’re spoken."],
            ["Faithful refine", "Cleans pasted text for the ear without changing the author’s words."],
            ["Quietly shared", "Send a piece to a friend; it waits 30 days in their library."],
          ].map(([h, b]) => (
            <div key={h} style={{ flex: "1 1 140px", minWidth: 140 }}>
              <div style={{ fontFamily: "var(--font-display)", color: "var(--brass)", fontSize: 15 }}>{h}</div>
              <div style={{ fontSize: 13, color: "var(--ink-soft)", marginTop: 4, lineHeight: 1.5 }}>{b}</div>
            </div>
          ))}
        </div>
      </div>
      <footer style={{ padding: "18px 26px", borderTop: "1px solid var(--rule)", color: "var(--muted)", fontSize: 12 }}>
        Lectern · a reading-room prototype
      </footer>
    </div>
  );
}
