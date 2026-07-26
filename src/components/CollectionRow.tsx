"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useItemsMaybe } from "@/context/ItemsContext";
import { useSnippetsMaybe } from "@/context/SnippetsContext";
import { useListsMaybe } from "@/context/ListsContext";
import { useShare } from "@/context/ShareProvider";
import { useReader } from "@/context/ReaderProvider";
import { useListPicker } from "@/context/ListPickerProvider";
import type { CollectionEntry } from "@/lib/collection";
import { cardAccessibleName, hostOf } from "@/lib/card-a11y";
import { listenProgress, formatListen } from "@/lib/listen-progress";
import {
  loadLastSentence,
  onPlaybackProgress,
  type PlaybackMark,
} from "@/lib/playback-progress";
import { firstName } from "@/lib/display-name";
import CardActionsMenu, { type CardAction } from "./CardActionsMenu";
import ListDeleteDialog from "./ListDeleteDialog";
import {
  Play,
  Speaker,
  Link,
  ListGlyph,
  Restore,
  Trash,
  Plus,
  PlusCircle,
  MinusCircle,
  X,
  Share,
  ArchiveDown,
} from "./atrium-icons";

function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const p = new URL(url);
    return ["http:", "https:"].includes(p.protocol) ? url : null;
  } catch {
    return null;
  }
}

// One row of the merged Collection / Archive / Inbox / list screen — the SAME
// card everywhere, only the menu actions and the meta line vary by variant. An
// "Article" (link) opens its URL externally and has no play-ring (links have no
// in-app reader/TTS); a "Passage" (snippet) opens the in-app reading view and
// gets a play-ring → autoplay; a "List" navigates to its detail screen and
// shows "List · {n} items". Optimistic archive/restore animates the row out
// (.exit) before the context drops it; delete/dismiss are confirm-gated (a
// list's delete opens the delete-choice dialog: delete items vs release them).
// Inbox rows are materialized share copies: their actions come via
// `inboxActions` (the providers aren't mounted on that tab — hence the
// null-safe context hooks) and their meta is "from {sender}". Rows on a LIST
// screen (variant "list") get Remove from List instead of Archive/Delete —
// items inside a list have no individual lifecycle for now — wired through
// `listActions` (that screen owns its own fetch, no providers).
export default function CollectionRow({
  entry,
  variant = "active",
  inboxActions,
  listActions,
}: {
  entry: CollectionEntry;
  variant?: "active" | "archived" | "inbox" | "list";
  inboxActions?: { onSave: () => void; onDismiss: () => void };
  listActions?: { onRemove: () => void };
}) {
  const items = useItemsMaybe();
  const snippets = useSnippetsMaybe();
  const lists = useListsMaybe();
  const { openShare } = useShare();
  const { openReader } = useReader();
  const { openListPicker } = useListPicker();
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const archived = variant === "archived";
  const inbox = variant === "inbox";
  const inList = variant === "list";

  // Tap opens the row; a hold-then-drag (dnd-kit reorder) must NOT also open it.
  const movedRef = useRef(false);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const isArticle = entry.kind === "article";
  const isList = entry.kind === "list";
  const passageId = entry.kind === "passage" ? entry.snippet.id : null;

  // A passage card's listen progress ("{x}/{n} min listen") comes from the
  // per-device resume mark (localStorage). Loaded after mount (SSR has no
  // storage → first render is the plain "{n} min listen", matching the server),
  // then kept live via the progress event so listening under the reading-view
  // overlay updates the card the moment it advances.
  const [mark, setMark] = useState<PlaybackMark | null>(null);
  useEffect(() => {
    if (!passageId) return;
    const load = () => setMark(loadLastSentence(passageId));
    load();
    return onPlaybackProgress(passageId, setMark);
  }, [passageId]);

  const title = isList
    ? entry.list.title || "Untitled list"
    : isArticle
      ? entry.item.title || "Untitled article"
      : entry.snippet.title || "Untitled passage";

  const animateOut = (fn: () => void) => {
    setLeaving(true);
    setTimeout(fn, 320);
  };

  function onArchive() {
    if (isList) animateOut(() => lists?.archiveList(entry.id));
    else if (isArticle) animateOut(() => items?.archiveItem(entry.id));
    else animateOut(() => snippets?.archiveSnippet(entry.id));
  }
  function onRestore() {
    if (isList) animateOut(() => lists?.unarchiveList(entry.id));
    else if (isArticle) animateOut(() => items?.unarchiveItem(entry.id));
    else animateOut(() => snippets?.unarchiveSnippet(entry.id));
  }
  function onDelete() {
    // A list's delete needs the what-happens-to-the-items choice; item/snippet
    // removeItem/removeSnippet open the plain confirm dialog themselves.
    if (isList) setDeleteDialog(true);
    else if (isArticle) items?.removeItem(entry.id);
    else snippets?.removeSnippet(entry.id);
  }
  function onShareCard() {
    openShare({ type: isList ? "list" : isArticle ? "link" : "snippet", id: entry.id, title });
  }
  function onAddToList() {
    openListPicker({ kind: isArticle ? "article" : "passage", id: entry.id });
  }
  function onRemoveFromList() {
    animateOut(() => listActions?.onRemove());
  }

  const shareAction: CardAction = { label: "Share", testid: "card-menu-share", onClick: onShareCard, icon: <Share /> };
  const archiveAction: CardAction = { label: "Archive", testid: "card-menu-archive", onClick: onArchive, icon: <ArchiveDown /> };
  const restoreAction: CardAction = { label: "To Collection", testid: "card-menu-archive", onClick: onRestore, icon: <Restore /> };
  const deleteAction: CardAction = { label: "Delete", testid: "card-menu-delete", onClick: onDelete, danger: true, icon: <Trash /> };
  const addToListAction: CardAction = { label: "Add to List", testid: "card-menu-add-to-list", onClick: onAddToList, icon: <PlusCircle /> };
  const removeFromListAction: CardAction = { label: "Remove from List", testid: "card-menu-remove-from-list", onClick: onRemoveFromList, icon: <MinusCircle /> };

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

  // Menu per kind × variant. Lists never nest, so a list-kind row only ever
  // renders in active/archived/inbox variants; article/passage rows add the
  // Add-to-List entry (or, inside a list screen, swap Archive/Delete for
  // Remove from List — no individual lifecycle for in-list items, for now).
  const menuActions: CardAction[] = inbox
    ? inboxMenuActions
    : isList
      ? archived
        ? [restoreAction, deleteAction]
        : [shareAction, archiveAction, deleteAction]
      : inList
        ? [shareAction, removeFromListAction]
        : archived
          ? [restoreAction, addToListAction, deleteAction]
          : [shareAction, addToListAction, archiveAction, deleteAction];

  function handleClick() {
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    if (isList) {
      router.push(`/lists/${entry.id}`);
    } else if (isArticle) {
      const href = safeHref(entry.item.url);
      if (href) window.open(href, "_blank", "noopener,noreferrer");
    } else {
      // Open the reading view INSTANTLY from the snippet the list already holds — no
      // router.push, no server round-trip. The URL still becomes /passages/[id]
      // (ReaderProvider history.pushState) so back/deep-link/share behave.
      openReader(entry.snippet);
    }
  }

  // Meta line: LIST · n items  |  ARTICLE · host  |  PASSAGE · N min listen
  // (or "X/N min listen" once the reader has progressed — see listenProgress).
  // A shared row shows its sender — INSTEAD of the time/host on the Inbox
  // ("from Ana"), APPENDED elsewhere ("4 min listen · from Ana").
  const sharedBy = isList
    ? entry.list.shared_by_name
    : isArticle
      ? entry.item.shared_by_name
      : entry.snippet.shared_by_name;
  const from = sharedBy ? `from ${firstName(sharedBy)}` : null;
  let meta: string | null;
  if (inbox) {
    meta = from;
  } else {
    if (isList) {
      const n = entry.list.item_count;
      meta = `${n} ${n === 1 ? "item" : "items"}`;
    } else if (isArticle) {
      meta = hostOf(entry.item.url);
    } else {
      meta = formatListen(listenProgress(entry.snippet.body_markdown, mark));
    }
    if (from) meta = meta ? `${meta} · ${from}` : from;
  }

  const favicon = isArticle ? entry.item.favicon_url : null;

  return (
    <article
      className={`card ${leaving ? "exit" : ""}`}
      data-testid={isList ? "list-card" : isArticle ? "item-card" : "snippet-card"}
      data-kind={entry.kind}
    >
      {favicon && !faviconFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="thumb" src={favicon} alt="" referrerPolicy="no-referrer" onError={() => setFaviconFailed(true)} />
      ) : (
        // No site logo (or it failed): a minimal gallery glyph tile, on-brand —
        // a chain link for an article, a speaker for a passage (the audio/listen
        // unit), a bulleted list for a list. (Avoids the off-brand app-glyph.)
        // Decorative — aria-hidden so a screen reader doesn't read it as its own
        // stop; the card's accessible name carries the type. See src/lib/card-a11y.ts.
        <div className="thumb-glyph" aria-hidden="true">
          {isList ? (
            <ListGlyph className="thumb-glyph-svg" />
          ) : isArticle ? (
            <Link className="thumb-glyph-svg is-link" />
          ) : (
            <Speaker className="thumb-glyph-svg" />
          )}
        </div>
      )}

      <div
        role="link"
        tabIndex={0}
        // ONE atomic screen-reader stop for the whole card: a single clean readout
        // ("Passage: {title}. {N} minute listen.") instead of TalkBack descending
        // into the styled title/meta children and reading their formatting. The
        // visible title/meta below are aria-hidden — the name conveys them.
        aria-label={cardAccessibleName(entry, mark)}
        data-testid={isList || isArticle ? undefined : "snippet-card-link"}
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
          <span className="type-tag">{isList ? "List" : isArticle ? "Article" : "Passage"}</span>
          {meta && (
            <>
              <span className="dot" />
              <span data-testid="card-meta-text" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{meta}</span>
            </>
          )}
        </div>
      </div>

      <div className={`card-actions ${isList || isArticle || archived ? "center" : ""}`}>
        {!isList && !isArticle && !archived && (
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
        <CardActionsMenu
          actions={menuActions}
          // An active PASSAGE is a single screen-reader stop: its actions live in
          // the reading view the card opens (Share/Archive/Delete there), so the
          // on-card menu is pointer-only. An ARTICLE opens an external URL and a
          // LIST's detail screen has no archive/delete surface — both KEEP the
          // menu reachable to AT (there'd be nowhere else to reach the actions).
          presentational={!inbox && !isList && !isArticle && !archived && !inList}
        />
      </div>

      {deleteDialog && isList && (
        <ListDeleteDialog
          listTitle={title}
          releaseLabel={archived ? "Return items to Archive" : "Return items to Collection"}
          onDeleteItems={() => {
            setDeleteDialog(false);
            animateOut(() => lists?.deleteList(entry.id, "delete-items"));
          }}
          onReleaseItems={() => {
            setDeleteDialog(false);
            animateOut(() => lists?.deleteList(entry.id, "release-items"));
          }}
          onCancel={() => setDeleteDialog(false)}
        />
      )}
    </article>
  );
}
