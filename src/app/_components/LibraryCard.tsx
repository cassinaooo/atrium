"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { LibraryItem } from "@/proto/mock/types";
import { useStore } from "@/proto/mock/store";
import { useUI } from "./UIProvider";
import { Play, Dots, Share, ArchiveDown, Trash, Restore } from "./icons";
import { fmtListenShort } from "./util";

export function LibraryCard({
  item,
  variant = "active",
}: {
  item: LibraryItem;
  variant?: "active" | "archived";
}) {
  const store = useStore();
  const ui = useUI();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const animateOut = (fn: () => void) => {
    setMenu(false);
    setLeaving(true);
    setTimeout(fn, 320);
  };

  const onArchive = () => animateOut(() => store.archiveItem(item.id));
  const onRestore = () => animateOut(() => store.restoreItem(item.id));
  const onDelete = async () => {
    setMenu(false);
    const ok = await ui.confirm({
      title: "Delete for good?",
      body: "This removes it from your library permanently. Archived items can be restored — deleted ones cannot.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (ok) animateOut(() => store.deleteItem(item.id));
  };

  const isLink = item.type === "link";

  return (
    <article className={`card ${leaving ? "exit" : ""}`}>
      {item.coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="thumb" src={item.coverUrl} alt="" />
      ) : (
        <div className="thumb-glyph">{isLink ? "❦" : "¶"}</div>
      )}

      <Link href={`/read/${item.id}`} className="card-body" prefetch={false}>
        <div className="card-title">{item.title}</div>
        <div className="card-meta" style={{ flexWrap: "nowrap", overflow: "hidden" }}>
          <span className="type-tag">{isLink ? "Article" : "Passage"}</span>
          <span className="dot" />
          <span style={{ whiteSpace: "nowrap" }}>{fmtListenShort(item.durationSec)}</span>
          {isLink && item.host && (
            <>
              <span className="dot" />
              <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
                {item.host}
              </span>
            </>
          )}
        </div>
      </Link>

      <Link
        href={`/read/${item.id}?play=1`}
        className="play-chip"
        aria-label="Listen"
        prefetch={false}
      >
        <Play className="" />
      </Link>

      <button
        className="icon-btn"
        style={{ alignSelf: "center" }}
        onClick={() => setMenu((m) => !m)}
        aria-label="More actions"
      >
        <Dots className="" />
      </button>

      {menu && (
        <>
          <div style={{ position: "fixed", inset: 0, zIndex: 49 }} onClick={() => setMenu(false)} />
          <div className="menu">
            {variant === "active" ? (
              <>
                <button onClick={() => { setMenu(false); ui.openShare(item); }}>
                  <Share className="" /> Share
                </button>
                <div className="sep" />
                <button onClick={onArchive}>
                  <ArchiveDown className="" /> Archive
                </button>
                <div className="sep" />
                <button className="danger" onClick={onDelete}>
                  <Trash className="" /> Delete
                </button>
              </>
            ) : (
              <>
                <button onClick={onRestore}>
                  <Restore className="" /> Restore to shelf
                </button>
                <div className="sep" />
                <button className="danger" onClick={onDelete}>
                  <Trash className="" /> Delete
                </button>
              </>
            )}
          </div>
        </>
      )}
    </article>
  );
}
