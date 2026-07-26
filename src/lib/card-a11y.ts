import type { CollectionEntry } from "./collection";
import { firstName } from "./display-name";
import { listenProgress, formatListenAccessible } from "./listen-progress";
import type { PlaybackMark } from "./playback-progress";

// A display host for a URL (leading www. stripped), or null if it can't be
// parsed. Shared by the card's visible meta line and its accessible name so the
// two never drift.
export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

// The single string a screen reader speaks for a WHOLE card. The Collection card
// is one atomic focus stop, so this accessible name replaces TalkBack descending
// into the styled children and reading the decorative thumbnail glyph,
// the inline formatting ("21 pixels color brown"), and the separate Listen / More
// actions controls as their own stops (the a11y UX walkthrough, 01:18–06:36).
//
// TalkBack appends "link, double tap to activate" from the element's role, so the
// name must NOT bake in the gesture. Mirrors the readout the tester asked for:
// "Passage: {title}. {N} minute listen." / "Article: {title}. {host}."
//
// `mark` (a passage's per-device resume point, from localStorage) upgrades the
// listen clause to "{x} of {n} minute listen" once playback has started — kept in
// lockstep with the visible "{x}/{n} min listen" so the two never drift.
export function cardAccessibleName(
  entry: CollectionEntry,
  mark?: PlaybackMark | null
): string {
  // Shared rows carry sender attribution ("From Ana.") wherever they live —
  // Inbox, Collection or Archive.
  const from = (name: string | null | undefined) =>
    name ? ` From ${firstName(name)}.` : "";
  if (entry.kind === "article") {
    const title = entry.item.title || "Untitled article";
    const host = hostOf(entry.item.url);
    const base = host ? `Article: ${title}. ${host}.` : `Article: ${title}.`;
    return base + from(entry.item.shared_by_name);
  }
  if (entry.kind === "list") {
    const title = entry.list.title || "Untitled list";
    const n = entry.list.item_count;
    return `List: ${title}. ${n} ${n === 1 ? "item" : "items"}.` + from(entry.list.shared_by_name);
  }
  const title = entry.snippet.title || "Untitled passage";
  const listen = formatListenAccessible(listenProgress(entry.snippet.body_markdown, mark ?? null));
  return `Passage: ${title}. ${listen}.` + from(entry.snippet.shared_by_name);
}
