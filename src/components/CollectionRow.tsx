"use client";

import { useRef, useState } from "react";
import { useItems } from "@/context/ItemsContext";
import { useSnippets } from "@/context/SnippetsContext";
import { useShare } from "@/context/ShareProvider";
import { useReader } from "@/context/ReaderProvider";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import type { CollectionEntry } from "@/lib/collection";
import { cardAccessibleName, hostOf } from "@/lib/card-a11y";
import CardActionsMenu, { type CardAction } from "./CardActionsMenu";
import { Play, Restore, Trash } from "./atrium-icons";

function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const p = new URL(url);
    return ["http:", "https:"].includes(p.protocol) ? url : null;
  } catch {
    return null;
  }
}

// One row of the merged Collection. An "Article" (link) opens its URL externally
// and has no play-ring (links have no in-app reader/TTS); a "Passage" (snippet)
// opens the in-app reading view and gets a play-ring → autoplay. Tag + thumb/
// glyph tell the two apart. Optimistic archive/restore animates the row out
// (.exit) before the context drops it; delete is gated by the confirm dialog.
export default function CollectionRow({
  entry,
  variant = "active",
}: {
  entry: CollectionEntry;
  variant?: "active" | "archived";
}) {
  const items = useItems();
  const snippets = useSnippets();
  const { openShare } = useShare();
  const { openReader } = useReader();
  const [leaving, setLeaving] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const archived = variant === "archived";

  // Tap opens the row; a hold-then-drag (dnd-kit reorder) must NOT also open it.
  const movedRef = useRef(false);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const isArticle = entry.kind === "article";
  const title =
    (isArticle ? entry.item.title : entry.snippet.title) ||
    (isArticle ? "Untitled link" : "Untitled passage");

  const animateOut = (fn: () => void) => {
    setLeaving(true);
    setTimeout(fn, 320);
  };

  function onArchive() {
    if (isArticle) animateOut(() => items.archiveItem(entry.id));
    else animateOut(() => snippets.archiveSnippet(entry.id));
  }
  function onRestore() {
    if (isArticle) animateOut(() => items.unarchiveItem(entry.id));
    else animateOut(() => snippets.unarchiveSnippet(entry.id));
  }
  function onDelete() {
    // removeItem/removeSnippet open the confirm dialog themselves.
    if (isArticle) items.removeItem(entry.id);
    else snippets.removeSnippet(entry.id);
  }
  function onShareCard() {
    openShare({ type: isArticle ? "link" : "snippet", id: entry.id, title });
  }

  // Archived rows: Restore (testid card-menu-archive, as before) + Delete; active
  // rows use the default Share / Archive / Delete trio.
  const archivedActions: CardAction[] = [
    { label: "Restore", testid: "card-menu-archive", onClick: onRestore, icon: <Restore /> },
    { label: "Delete", testid: "card-menu-delete", onClick: onDelete, danger: true, icon: <Trash /> },
  ];

  function handleClick() {
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    if (isArticle) {
      const href = safeHref(entry.item.url);
      if (href) window.open(href, "_blank", "noopener,noreferrer");
    } else {
      // Open the reading view INSTANTLY from the snippet the list already holds — no
      // router.push, no server round-trip. The URL still becomes /snippets/[id]
      // (ReaderProvider history.pushState) so back/deep-link/share behave.
      openReader(entry.snippet);
    }
  }

  // Meta line: ARTICLE · host  |  PASSAGE · ~N min listen
  let meta: string | null;
  if (isArticle) {
    meta = hostOf(entry.item.url);
  } else {
    const minutes = listenMinutes(countWords(entry.snippet.body_markdown));
    meta = `${minutes} min listen`;
  }

  const favicon = isArticle ? entry.item.favicon_url : null;

  return (
    <article
      className={`card ${leaving ? "exit" : ""}`}
      data-testid={isArticle ? "item-card" : "snippet-card"}
      data-kind={entry.kind}
    >
      {favicon && !faviconFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="thumb" src={favicon} alt="" referrerPolicy="no-referrer" onError={() => setFaviconFailed(true)} />
      ) : (
        // No site logo (or it failed): a minimal gallery glyph tile, on-brand —
        // ▢ for an article, ¶ for a passage. (Avoids the off-brand app-glyph.)
        // Decorative — aria-hidden so a screen reader doesn't read it as its own
        // stop ("paragraph mark" / "21 pixels color brown"); the card's
        // accessible name carries the type. See src/lib/card-a11y.ts.
        <div className="thumb-glyph" aria-hidden="true">{isArticle ? "▢" : "¶"}</div>
      )}

      <div
        role="link"
        tabIndex={0}
        // ONE atomic screen-reader stop for the whole card: a single clean readout
        // ("Passage: {title}. {N} minute listen.") instead of TalkBack descending
        // into the styled title/meta children and reading their formatting. The
        // visible title/meta below are aria-hidden — the name conveys them.
        aria-label={cardAccessibleName(entry)}
        data-testid={isArticle ? undefined : "snippet-card-link"}
        className="card-body"
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
          }
        }}
        onPointerDown={(e) => {
          movedRef.current = false;
          downPos.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!downPos.current) return;
          if (Math.hypot(e.clientX - downPos.current.x, e.clientY - downPos.current.y) > 10) {
            movedRef.current = true;
          }
        }}
        style={{ cursor: "pointer" }}
      >
        <div className="card-title" aria-hidden="true">{title}</div>
        <div className="card-meta" aria-hidden="true" style={{ flexWrap: "nowrap", overflow: "hidden" }}>
          <span className="type-tag">{isArticle ? "Article" : "Passage"}</span>
          {meta && (
            <>
              <span className="dot" />
              <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</span>
            </>
          )}
        </div>
      </div>

      <div className={`card-actions ${isArticle || archived ? "center" : ""}`}>
        {!isArticle && !archived && (
          // A real link to the passage (deep-linkable, cmd/middle-click opens the route
          // fallback in a new tab) whose left-click is intercepted to open the reading
          // view as an INSTANT overlay — progressive enhancement over the /snippets/[id]
          // route. aria-label "Listen" keeps it the passage's play affordance.
          <a
            href={`/snippets/${entry.id}`}
            className="play-chip"
            aria-label="Listen"
            // Pointer-only affordance: hidden from the a11y tree AND tab order so
            // the card stays a single screen-reader stop. Redundant to AT because
            // opening the passage (the card's primary action) is how you listen.
            aria-hidden="true"
            tabIndex={-1}
            onClick={(e) => {
              // Let the browser handle modifier / non-primary clicks (open in new tab).
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              e.stopPropagation();
              openReader(entry.snippet);
            }}
          >
            <Play />
          </a>
        )}
        {archived ? (
          <CardActionsMenu actions={archivedActions} />
        ) : (
          <CardActionsMenu
            onShare={onShareCard}
            onArchive={onArchive}
            onDelete={onDelete}
            archiveLabel="Archive"
            // Every ACTIVE card is a single screen-reader stop: the on-card menu is
            // pointer-only (aria-hidden + tabIndex=-1). A passage's actions live in
            // the reading view its card opens; a link opens externally, so its
            // Share/Archive/Delete are pointer-only for now (the Links feature is a
            // flag-off WIP with no in-app action surface yet). Archived rows are the
            // exception — the menu stays reachable there (see archivedActions), as
            // it's the only way to Restore/Delete an archived item.
            presentational
          />
        )}
      </div>
    </article>
  );
}
