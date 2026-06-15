"use client";

import React, { useState } from "react";
import type { LibraryItem } from "@/proto/mock/types";
import { RECENT_RECIPIENTS } from "@/proto/mock/seed";
import { SHARE_TTL_DAYS } from "@/proto/mock/store";
import { Check, X, Share as ShareIcon } from "./icons";
import { initial } from "./util";
import { brand } from "./brand";

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ShareSheet({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const [email, setEmail] = useState("");
  const [phase, setPhase] = useState<"compose" | "sending" | "sent">("compose");
  const [target, setTarget] = useState<{ name?: string; email: string } | null>(null);

  const noun = (item.type === "link" ? brand.termArticle : brand.termText).toLowerCase();

  async function send(to: { name?: string; email: string }) {
    setTarget(to);
    setPhase("sending");
    await delay(900); // POST /api/shares — create + push
    setPhase("sent");
    await delay(1100);
    onClose();
  }

  const valid = /.+@.+\..+/.test(email);

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-label="Share">
        <div className="sheet-grip" />

        {phase === "sent" ? (
          <div style={{ textAlign: "center", padding: "20px 0 8px" }}>
            <div
              className="recip"
              style={{ background: "var(--accent)", margin: "0 auto 14px", width: 52, height: 52 }}
            >
              <Check className="" />
            </div>
            <div className="sheet-title">Sent to {target?.name || target?.email}</div>
            <p style={{ color: "var(--muted)", fontSize: 13.5 }}>
              They have {SHARE_TTL_DAYS} days to open it.
            </p>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div className="sheet-title">Send this {noun}</div>
              <button className="icon-btn" onClick={onClose} aria-label="Close">
                <X className="" />
              </button>
            </div>
            <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 14 }}>
              A copy of “{item.title.slice(0, 42)}
              {item.title.length > 42 ? "…" : ""}” goes to their library.
            </p>

            <div className="label" style={{ marginBottom: 8 }}>Recent</div>
            <div style={{ display: "flex", gap: 16, marginBottom: 18 }}>
              {RECENT_RECIPIENTS.map((r) => (
                <button
                  key={r.email}
                  onClick={() => send(r)}
                  disabled={phase === "sending"}
                  style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}
                >
                  <span className="recip" style={{ background: r.color }}>
                    {initial(r.name)}
                  </span>
                  <span style={{ fontSize: 12, color: "var(--ink-soft)" }}>{r.name}</span>
                </button>
              ))}
            </div>

            <div className="label" style={{ marginBottom: 8 }}>Or by email</div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="field"
                placeholder="name@example.com"
                value={email}
                inputMode="email"
                onChange={(e) => setEmail(e.target.value)}
                disabled={phase === "sending"}
              />
              <button
                className="btn btn-brass"
                disabled={!valid || phase === "sending"}
                onClick={() => send({ email })}
              >
                {phase === "sending" ? "Sending…" : <ShareIcon className="" />}
              </button>
            </div>
            <p style={{ color: "var(--muted)", fontSize: 12, marginTop: 12 }}>
              Shared items expire after {SHARE_TTL_DAYS} days. If they’re not a member yet, they’ll
              get it the first time they sign in.
            </p>
          </>
        )}
      </div>
    </>
  );
}
