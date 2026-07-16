"use client";

import { useState } from "react";
import type { Share } from "@/lib/shares-db";
import { useSharedItems } from "@/context/SharedContext";
import { firstName } from "@/lib/display-name";
import { Plus, X, Speaker, Link } from "./atrium-icons";

interface Props {
  share: Share;
}

// A received share in the Inbox (the /shared route). Rendered as a STANDARD
// Collection row — glyph + title + "{Article|Passage} · from {sender}" — with the
// same right-side action stack the other lists use: ✕ Dismiss (reject — confirm-
// gated, since a one-time copy can't be recovered) over + Accept (→ materialise
// into the recipient's own Collection). Borderless accent icons, like the play-
// ring. Same row height as Collection. No TTL; no in-tab preview (the docked
// player is reading-screen only).
export default function SharedCard({ share }: Props) {
  const { acceptShare, rejectShare } = useSharedItems();
  const [leaving, setLeaving] = useState(false);

  const isSnippet = share.item_type === "snippet";
  const payload = share.payload as { title?: string };
  const title = payload.title || (isSnippet ? "Untitled passage" : "Shared article");

  function accept() {
    setLeaving(true);
    setTimeout(() => acceptShare(share.id), 320);
  }

  return (
    <article className={`card ${leaving ? "exit" : ""}`} data-testid="shared-card">
      <div className="thumb-glyph" aria-hidden="true">
        {isSnippet ? <Speaker className="thumb-glyph-svg" /> : <Link className="thumb-glyph-svg is-link" />}
      </div>

      <div className="card-body">
        <div className="card-title">{title}</div>
        <div className="card-meta" style={{ flexWrap: "nowrap", overflow: "hidden" }}>
          <span className="type-tag">{isSnippet ? "Passage" : "Article"}</span>
          <span className="dot" />
          <span data-testid="shared-by" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            from {firstName(share.sender_name)}
          </span>
        </div>
      </div>

      <div className="card-actions">
        <button
          type="button"
          className="act-chip"
          onClick={() => rejectShare(share.id)}
          data-testid="card-menu-reject"
          aria-label="Dismiss"
        >
          <X />
        </button>
        <button
          type="button"
          className="act-chip"
          onClick={accept}
          data-testid="card-menu-accept"
          aria-label="Add to collection"
        >
          <Plus />
        </button>
      </div>
    </article>
  );
}
