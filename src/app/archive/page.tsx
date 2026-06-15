"use client";

import React from "react";
import { Shell } from "@/app/_components/Shell";
import { LibraryCard } from "@/app/_components/LibraryCard";
import { brand } from "@/app/_components/brand";
import { useStore, archivedItems } from "@/proto/mock/store";

export default function ArchivePage() {
  const store = useStore();
  const items = archivedItems(store.items);
  return (
    <Shell>
      <div className="rule-flourish">{brand.nav.archive}</div>
      {items.length ? (
        <div className="list">
          {items.map((item) => (
            <LibraryCard key={item.id} item={item} variant="archived" />
          ))}
        </div>
      ) : (
        <div className="empty">
          <div className="glyph">▢</div>
          <p style={{ marginTop: 10 }}>{brand.emptyArchive}</p>
        </div>
      )}
    </Shell>
  );
}
