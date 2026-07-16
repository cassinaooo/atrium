"use client";

import { useRef, useState } from "react";
import { useItemsMaybe } from "@/context/ItemsContext";
import { useSnippetsMaybe } from "@/context/SnippetsContext";
import { useShare } from "@/context/ShareProvider";
import { useReader } from "@/context/ReaderProvider";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import type { CollectionEntry } from "@/lib/collection";
import { cardAccessibleName, hostOf } from "@/lib/card-a11y";
import { firstName } from "@/lib/display-name";
import CardActionsMenu, { type CardAction } from "./CardActionsMenu";
import { Play, Speaker, Link, Restore, Trash, Plus, X } from "./atrium-icons";

function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const p = new URL(url);
    return ["http:", "https:"].includes(p.protocol) ? url : null;
  } catch {
    return null;
  }
}

// One row of the merged Collection / Archive / Inbox — the SAME card
// everywhere, only the menu actions and the meta line vary by variant. An
// "Article" (link) opens its URL externally and has no play-ring (links have no
// in-app reader/TTS); a "Passage" (snippet) opens the in-app reading view and
// gets a play-ring → autoplay. Optimistic archive/restore animates the row out
// (.exit) before the context drops it; delete/dismiss are confirm-gated.
// Inbox rows are materialized share copies: their actions come via
// `inboxActions` (the Items/Snippets providers aren't mounted on that tab —
// hence the null-safe context hooks) and their meta is "from {sender}".
export default function CollectionRow({
  entry,
  variant = "active",
  inboxActions,
}: {
  entry: CollectionEntry;
  variant?: "active" | "archived" | "inbox";
  inboxActions?: { onSave: () => void; onDismiss: () => void };
}) {
  const items = useItemsMaybe();
  const snippets = useSnippetsMaybe();
  const { openShare } = useShare();
  const { openReader } = useReader();
  const [leaving, setLeaving] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const archived = variant === "archived";
  const inbox = variant === "inbox";

  // Tap opens the row; a hold-then-drag (dnd-kit reorder) must NOT also open it.
  const movedRef = useRef(false);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const isArticle = entry.kind === "article";
  const title =
    (isArticle ? entry.item.title : entry.snippet.title) ||
    (isArticle ? "Untitled article" : "Untitled passage");

  const animateOut = (fn: () => void) => {
    setLeaving(true);
    setTimeout(fn, 320);
  };

  function onArchive() {
    if (isArticle) animateOut(() => items?.archiveItem(entry.id));
    else animateOut(() => snippets?.archiveSnippet(entry.id));
  }
  function onRestore() {
    if (isArticle) animateOut(() => items?.unarchiveItem(entry.id));
    else animateOut(() => snippets?.unarchiveSnippet(entry.id));
  }
  function onDelete() {
    // removeItem/removeSnippet open the confirm dialog themselves.
    if (isArticle) items?.removeItem(entry.id);
    else snippets?.removeSnippet(entry.id);
  }
  function onShareCard() {
    openShare({ type: isArticle ? "link" : "snippet", id: entry.id, title });
  }

  // Archived rows: To Collection (testid card-menu-archive, as before) + Delete;
  // inbox rows: Save / Dismiss (dismiss is confirm-gated upstream); active rows
  // use the default Share / Archive / Delete trio.
  const archivedActions: CardAction[] = [
    { label: "To Collection", testid: "card-menu-archive", onClick: onRestore, icon: <Restore /> },
    { label: "Delete", testid: "card-menu-delete", onClick: onDelete, danger: true, icon: <Trash /> },
  ];
  const inboxMenuActions: CardAction[] = [
    {
      label: "Save",
      testid: "card-menu-accept",
      onClick: () => animateOut(() => inboxActions?.onSave()),
      icon: <Plus />,
    },
    {
      label: "Dismiss",
      testid: "card-menu-reject",
      onClick: () => inboxActions?.onDismiss(),
      danger: true,
      icon: <X />,
    },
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
      // router.push, no server round-trip. The URL still becomes /passages/[id]
      // (ReaderProvider history.pushState) so back/deep-link/share behave.
      openReader(entry.snippet);
    }
  }

  // Meta line: ARTICLE · host  |  PASSAGE · ~N min listen. A shared row shows
  // its sender — INSTEAD of the time/host on the Inbox ("from Ana"), APPENDED
  // elsewhere ("4 min listen · from Ana").
  const sharedBy = isArticle ? entry.item.shared_by_name : entry.snippet.shared_by_name;
  const from = sharedBy ? `from ${firstName(sharedBy)}` : null;
  let meta: string | null;
  if (inbox) {
    meta = from;
  } else {
    if (isArticle) {
      meta = hostOf(entry.item.url);
    } else {
      const minutes = listenMinutes(countWords(entry.snippet.body_markdown));
      meta = `${minutes} min listen`;
    }
    if (from) meta = meta ? `${meta} · ${from}` : from;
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
        // a chain link for an article, a speaker for a passage (the audio/listen
        // unit). (Avoids the off-brand app-glyph.) Decorative — aria-hidden so a
        // screen reader doesn't read it as its own stop; the card's accessible
        // name carries the type. See src/lib/card-a11y.ts.
        <div className="thumb-glyph" aria-hidden="true">
          {isArticle ? <Link className="thumb-glyph-svg is-link" /> : <Speaker className="thumb-glyph-svg" />}
        </div>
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
          // view as an INSTANT overlay — progressive enhancement over the /passages/[id]
          // route. aria-label "Listen" keeps it the passage's play affordance.
          <a
            href={`/passages/${entry.id}`}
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
        {inbox ? (
          <CardActionsMenu actions={inboxMenuActions} />
        ) : archived ? (
          <CardActionsMenu actions={archivedActions} />
        ) : (
          <CardActionsMenu
            onShare={onShareCard}
            onArchive={onArchive}
            onDelete={onDelete}
            archiveLabel="Archive"
            // An active PASSAGE is a single screen-reader stop: its actions live in
            // the reading view the card opens (Share/Archive/Delete there), so the
            // on-card menu is pointer-only. An ARTICLE opens an external URL with no
            // in-app action surface, so it KEEPS the menu reachable to AT — making it
            // pointer-only would strip Share/Archive/Delete from screen-reader users
            // entirely (there'd be nowhere else to reach them).
            presentational={!isArticle}
          />
        )}
      </div>
    </article>
  );
}
