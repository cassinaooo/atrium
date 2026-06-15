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
          Read it.
          <br />
          Or be read to.
        </h1>
        <p style={{ color: "var(--ink-soft)", fontSize: 16, lineHeight: 1.6, maxWidth: 360 }}>
          A calm gallery for the articles and passages you mean to get to — each one
          ready to be read aloud, the words lit as they’re spoken.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 28, maxWidth: 340 }}>
          <Link href="/login" className="btn btn-brass btn-lg btn-block">
            <Play className="" /> Get started
          </Link>
          <Link href="/" className="btn btn-ghost btn-lg btn-block">
            See a demo collection
          </Link>
        </div>

        <div style={{ display: "flex", gap: 22, marginTop: 44, flexWrap: "wrap" }}>
          {[
            ["Listen-first", "Every link and passage becomes audio with the words lit as they’re spoken."],
            ["Faithful refine", "Cleans pasted text for the ear without changing the author’s words."],
            ["Quietly shared", "Send a passage to a friend; it waits 30 days in their collection."],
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
