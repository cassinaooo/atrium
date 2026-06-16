"use client";

import { useState } from "react";
import type { Share } from "@/lib/shares-db";
import { useSharedItems } from "@/context/SharedContext";
import { firstName, avatarInitial } from "@/lib/display-name";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import { Check, X } from "./atrium-icons";

interface Props {
  share: Share;
}

function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// A received share in the Inbox (the /shared route relabelled). Atrium card with
// the sender + duration along the bottom and inline actions: an icon-only ✕
// Dismiss (reject — confirmation-gated, since a one-time copy can't be recovered)
// and a bronze "To collection" (accept → materialise into the recipient's own
// Collection). No expiry/TTL. No in-tab preview play (the docked player is
// reading-screen only).
export default function SharedCard({ share }: Props) {
  const { acceptShare, rejectShare } = useSharedItems();
  const [leaving, setLeaving] = useState(false);

  const isSnippet = share.item_type === "snippet";
  const payload = share.payload as {
    title?: string;
    url?: string | null;
    body_markdown?: string;
  };
  const title = payload.title || (isSnippet ? "Untitled passage" : "Shared link");

  const words = isSnippet ? countWords(payload.body_markdown ?? "") : 0;
  const meta = isSnippet ? `${listenMinutes(words)} min` : hostOf(payload.url);

  function accept() {
    setLeaving(true);
    setTimeout(() => acceptShare(share.id), 320);
  }

  return (
    <article className={`card card-shared ${leaving ? "exit" : ""}`} data-testid="shared-card">
      {/* Top: the usual Collection row — glyph + title + type-tag · duration. */}
      <div className="card-shared-main">
        <div className="thumb-glyph">{isSnippet ? "¶" : "▢"}</div>
        <div className="card-body">
          <div className="card-title">{title}</div>
          <div className="card-meta">
            <span className="type-tag">{isSnippet ? "Passage" : "Article"}</span>
            {meta && (
              <>
                <span className="dot" />
                <span style={{ whiteSpace: "nowrap" }}>{meta}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Footer: "Shared by …" + Dismiss (✕) + To collection. */}
      <div className="card-shared-foot">
        <div className="card-meta" style={{ marginTop: 0, flex: 1, minWidth: 0 }}>
          <span
            className="recip"
            style={{ width: 18, height: 18, fontSize: 10, background: "var(--ink)", color: "var(--accent-soft)", flex: "0 0 18px" }}
          >
            {avatarInitial(share.sender_name ?? "")}
          </span>
          <span data-testid="shared-by" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            Shared by {firstName(share.sender_name)}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          style={{ padding: "8px 11px" }}
          onClick={() => rejectShare(share.id)}
          data-testid="card-menu-reject"
          aria-label="Dismiss"
        >
          <X />
        </button>
        <button
          type="button"
          className="btn btn-brass"
          style={{ padding: "8px 12px" }}
          onClick={accept}
          data-testid="card-menu-accept"
        >
          <Check /> To collection
        </button>
      </div>
    </article>
  );
}
