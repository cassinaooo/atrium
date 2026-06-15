"use client";

import React from "react";
import { Shell } from "@/app/_components/Shell";
import { SharedCard } from "@/app/_components/SharedCard";
import { brand } from "@/app/_components/brand";
import { useStore } from "@/proto/mock/store";

export default function SharedPage() {
  const store = useStore();
  return (
    <Shell>
      <div className="rule-flourish">{brand.nav.shared}</div>
      {store.shares.length ? (
        <div className="list">
          {store.shares.map((s) => (
            <SharedCard key={s.id} share={s} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <div className="glyph">▢</div>
          <p style={{ marginTop: 10 }}>{brand.emptyShared}</p>
        </div>
      )}
    </Shell>
  );
}
