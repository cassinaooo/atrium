"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { ReceivedShare } from "@/proto/mock/types";
import { useStore } from "@/proto/mock/store";
import { Play, Check, X } from "./icons";
import { fmtListenShort, initial } from "./util";
import { brand } from "./brand";

export function SharedCard({ share }: { share: ReceivedShare }) {
  const store = useStore();
  const [leaving, setLeaving] = useState<"accept" | "reject" | null>(null);
  const item = share.item;
  const isLink = item.type === "link";

  const act = (kind: "accept" | "reject") => {
    setLeaving(kind);
    setTimeout(() => {
      if (kind === "accept") store.acceptShare(share.id);
      else store.rejectShare(share.id);
    }, 320);
  };

  return (
    <article className={`card ${leaving ? "exit" : ""}`} style={{ flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", gap: 12, width: "100%", alignItems: "center" }}>
        {item.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="thumb" src={item.coverUrl} alt="" />
        ) : (
          <div className="thumb-glyph">{isLink ? brand.glyphArticle : brand.glyphText}</div>
        )}
        <div className="card-body">
          <div className="card-title">{item.title}</div>
        </div>
        <Link href={`/read/${item.id}?play=1`} className="play-chip" aria-label="Preview listen">
          <Play className="" />
        </Link>
      </div>

      {/* sender + duration sit at the bottom, mirroring the collection cards */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, width: "100%" }}>
        <div className="card-meta" style={{ marginTop: 0, flex: 1 }}>
          <span
            className="recip"
            style={{ width: 18, height: 18, fontSize: 10, borderRadius: "50%", background: "var(--ink)", color: "var(--accent-soft)" }}
          >
            {initial(share.senderName)}
          </span>
          <span>{share.senderName}</span>
          <span className="dot" />
          <span style={{ whiteSpace: "nowrap" }}>{fmtListenShort(item.durationSec)}</span>
        </div>
        <button
          className="btn btn-ghost"
          style={{ padding: "8px 11px" }}
          onClick={() => act("reject")}
          aria-label="Dismiss"
        >
          <X className="" />
        </button>
        <button className="btn btn-brass" style={{ padding: "8px 12px" }} onClick={() => act("accept")}>
          <Check className="" /> To collection
        </button>
      </div>
    </article>
  );
}
