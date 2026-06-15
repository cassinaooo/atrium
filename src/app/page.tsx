"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Shell } from "./_components/Shell";
import { AddBar } from "./_components/AddBar";
import { LibraryCard } from "./_components/LibraryCard";
import { ListSkeleton } from "./_components/Skeletons";
import { Pencil } from "./_components/icons";
import { useStore, activeItems } from "@/proto/mock/store";

function Library() {
  const store = useStore();
  const sp = useSearchParams();
  const loading = sp.get("demo") === "loading";
  const items = activeItems(store.items);

  return (
    <Shell>
      <AddBar />
      <div className="rule-flourish" style={{ marginTop: 14 }}>The Shelf</div>

      {loading ? (
        <ListSkeleton />
      ) : items.length ? (
        <div className="list">
          {items.map((item) => (
            <LibraryCard key={item.id} item={item} />
          ))}
        </div>
      ) : (
        <div className="empty">
          <div className="glyph">❦</div>
          <p style={{ marginTop: 10 }}>Your shelf is empty. Paste a link above to begin.</p>
        </div>
      )}

      <Link
        href="/compose"
        aria-label="Write a passage"
        style={{
          position: "fixed",
          right: 18,
          bottom: "calc(86px + env(safe-area-inset-bottom))",
          zIndex: 35,
          width: 54,
          height: 54,
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          background: "linear-gradient(180deg, var(--brass-bright), var(--brass))",
          color: "#fdf6e6",
          boxShadow: "var(--shadow-md), inset 0 1px 0 rgba(255,255,255,0.25)",
        }}
      >
        <Pencil className="" />
      </Link>
    </Shell>
  );
}

export default function LibraryPage() {
  return (
    <Suspense>
      <Library />
    </Suspense>
  );
}
