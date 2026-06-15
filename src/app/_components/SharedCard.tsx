"use client";

import React, { useState } from "react";
import Link from "next/link";
import type { ReceivedShare } from "@/proto/mock/types";
import { useStore } from "@/proto/mock/store";
import { Play, Check, X } from "./icons";
import { fmtListen, initial } from "./util";
import { brand } from "./brand";

const daysLeft = (expiresAt: number, now = 1_750_000_100_000) =>
  Math.max(0, Math.ceil((expiresAt - now) / 86_400_000));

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
    <article className={`card ${leaving ? "exit" : ""}`} style={{ flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", gap: 12, width: "100%" }}>
        {item.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="thumb" src={item.coverUrl} alt="" />
        ) : (
          <div className="thumb-glyph">{isLink ? brand.glyphArticle : brand.glyphText}</div>
        )}
        <div className="card-body">
          <div className="card-title">{item.title}</div>
          <div className="card-meta">
            <span className="recip" style={{ width: 18, height: 18, fontSize: 10, background: "var(--oxblood)" }}>
              {initial(share.senderName)}
            </span>
            <span>{share.senderName}</span>
            <span className="dot" />
            <span>{fmtListen(item.durationSec)}</span>
          </div>
        </div>
        <Link href={`/read/${item.id}?play=1`} className="play-chip" aria-label="Preview listen">
          <Play className="" />
        </Link>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, width: "100%" }}>
        <span className="label" style={{ flex: 1 }}>
          Expires in {daysLeft(share.expiresAt)} days
        </span>
        <button className="btn btn-ghost" style={{ padding: "8px 12px" }} onClick={() => act("reject")}>
          <X className="" /> Decline
        </button>
        <button className="btn btn-brass" style={{ padding: "8px 12px" }} onClick={() => act("accept")}>
          <Check className="" /> Add to shelf
        </button>
      </div>
    </article>
  );
}
