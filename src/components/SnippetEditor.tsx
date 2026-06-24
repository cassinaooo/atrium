"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { suggestTitleFromBody } from "@/lib/snippet-stats";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";
import {
  initHistory,
  record,
  undo as undoHistory,
  redo as redoHistory,
  canUndo,
  canRedo,
  type History,
  type Snapshot,
} from "@/lib/editor-history";
import {
  sentenceBoundaries,
  paragraphBoundaries,
  extendToBoundary,
  extendToDocEdge,
  currentSentence,
  type Sel,
} from "@/lib/editor-selection";
import {
  decorate,
  stripMarkers,
  toCanonicalOffset,
  renderMarkerHtml,
  SENTENCE_MARK,
  PARAGRAPH_MARK,
  PRESENTATION_SPACE,
} from "@/lib/editor-markers";
import EditorDock, { type DockButton } from "@/components/EditorDock";
import { Copy, Cut, Trash, Paste, Undo, Redo, ToTop, ToBottom } from "@/components/atrium-icons";

export interface EditorInitial {
  id: string;
  title: string;
  body_markdown: string;
  speech_text: string | null;
  // LLM-refined TTS-friendly markdown (null = unrefined). body_markdown stays
  // canonical; when present this drives display + speech (reading-markdown.ts).
  refined_markdown: string | null;
  raw_html: string | null;
}

// markdown = edit (plain monospace textarea) · preview = live render.
// (Speech-override and raw-HTML tabs were removed as low-value; speech_text
// and raw_html stay in the schema/API — existing overrides are preserved by
// simply not sending the fields on save.)
type Mode = "markdown" | "preview";

const BODY_PLACEHOLDER = "Paste or type your snippet… formatting from a paste is kept.";

// Consecutive keystrokes within this window collapse into one undo step.
const COALESCE_MS = 500;

// CSS properties a mirror <div> must copy to wrap text identically to a textarea.
const MIRROR_PROPS = [
  "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontStyle", "fontVariant", "fontWeight", "fontStretch", "fontSize", "lineHeight",
  "fontFamily", "textAlign", "textTransform", "textIndent", "letterSpacing",
  "wordSpacing", "tabSize", "whiteSpace", "wordWrap", "wordBreak", "overflowWrap",
] as const;

// Viewport-relative top/bottom of the caret line. A textarea exposes no caret
// geometry, so we render an invisible clone with identical text + wrapping and
// read where a span at the caret offset lands. Browser-only (user-interaction).
function caretClientRect(el: HTMLTextAreaElement, pos: number): { top: number; bottom: number } {
  const cs = getComputedStyle(el);
  const div = document.createElement("div");
  const s = div.style;
  s.position = "absolute";
  s.visibility = "hidden";
  s.whiteSpace = "pre-wrap";
  s.wordWrap = "break-word";
  s.overflow = "hidden";
  s.height = "auto";
  s.left = "-9999px";
  s.top = "0";
  const sRec = s as unknown as Record<string, string>;
  const csRec = cs as unknown as Record<string, string>;
  for (const p of MIRROR_PROPS) sRec[p] = csRec[p];
  div.textContent = el.value.slice(0, pos);
  const span = document.createElement("span");
  span.textContent = el.value.slice(pos) || ".";
  div.appendChild(span);
  document.body.appendChild(div);
  // offsetTop is layout-relative (border-box top → caret line), so it's immune to
  // WHICH element scrolls; add the textarea's on-screen top for viewport coords.
  const caretOffset = span.offsetTop - el.scrollTop;
  document.body.removeChild(div);
  const top = el.getBoundingClientRect().top + caretOffset;
  const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
  return { top, bottom: top + lineHeight };
}

// The nearest ancestor that actually scrolls (the editor page scrolls <body>, not
// the window) — so we move the right element.
function scrollContainer(el: HTMLElement): HTMLElement {
  let n: HTMLElement | null = el.parentElement;
  while (n) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) return n;
    n = n.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

// Keep the caret comfortably in view. The bottom of the visible area is occluded
// by BOTH the on-screen keyboard (which shrinks visualViewport) AND the docked
// toolbar that floats above it — so the usable band ends at viewBottom minus the
// dock height. We scroll only when the caret leaves that band (or rises above the
// top bar), and when we do we re-anchor it to a QUARTER of the way down the
// viewport, which leaves generous room below it regardless of the dock/keyboard.
const CARET_ANCHOR = 0.25;
function keepCaretVisible(el: HTMLTextAreaElement | null, dockEl: HTMLElement | null) {
  if (!el || document.activeElement !== el) return;
  const { top, bottom } = caretClientRect(el, el.selectionEnd);
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewHeight = vv ? vv.height : window.innerHeight;
  const viewBottom = viewTop + viewHeight;
  const dockH = dockEl?.offsetHeight ?? 0;
  const MARGIN = 16;
  const safeTop = viewTop + 56 + MARGIN; // clear the sticky top bar
  const safeBottom = viewBottom - dockH - MARGIN; // clear the dock (+ keyboard)
  if (top < safeTop || bottom > safeBottom) {
    // Re-anchor the caret a quarter of the way down the visible viewport.
    scrollContainer(el).scrollTop += top - (viewTop + viewHeight * CARET_ANCHOR);
  }
}

export default function SnippetEditor({ initial }: { initial?: EditorInitial }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isEdit = !!initial?.id;

  const [title, setTitle] = useState(initial?.title ?? "");
  const [titleDirty, setTitleDirty] = useState(!!initial?.title);
  // The body lives in an undo/redo history (the canonical edited text is
  // hist.present.value) — a plain controlled textarea otherwise loses the
  // browser's native undo stack, and touch has no Ctrl/⌘+Z.
  const [hist, setHist] = useState<History>(() =>
    initHistory({ value: initial?.body_markdown ?? "", selStart: 0, selEnd: 0 })
  );
  const body = hist.present.value;
  const [rawHtml, setRawHtml] = useState<string | null>(initial?.raw_html ?? null);
  const [mode, setMode] = useState<Mode>("markdown");
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [engaged, setEngaged] = useState(false);
  const [kbOffset, setKbOffset] = useState(0);

  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  // Selection (in CANONICAL coords) to (re)apply after a value change re-renders.
  const pendingSelRef = useRef<Sel | null>(null);
  const lastEditRef = useRef<{ at: number; kind: "type" | "op" }>({ at: 0, kind: "op" });
  // True between compositionstart/end (IME) — don't re-decorate mid-composition.
  const composingRef = useRef(false);

  // Display text = canonical body with presentation markers (▪ sentence, ¶
  // paragraph) inserted, plus a canonical→decorated offset map. The textarea
  // shows this (transparent text) over a backdrop that paints the markers bronze;
  // all editing logic stays in canonical coords and maps through `decorated`.
  const decorated = useMemo(() => decorate(body), [body]);
  const toDecorated = (canonOffset: number) =>
    decorated.map[Math.max(0, Math.min(canonOffset, body.length))];
  const toCanonical = (decoratedOffset: number) =>
    toCanonicalOffset(decorated.text, decoratedOffset);

  // Prefill from a share-target draft (new snippets only).
  const draftId = !isEdit ? searchParams.get("draft") : null;
  useEffect(() => {
    if (!draftId) return;
    let cancelled = false;
    (async () => {
      const res = await apiFetch(`/api/snippets/drafts/${draftId}`);
      if (!res.ok || cancelled) return;
      const { draft } = await res.json();
      if (cancelled) return;
      const value = draft.body_markdown ?? "";
      setHist(initHistory({ value, selStart: value.length, selEnd: value.length }));
      if (draft.raw_html) setRawHtml(draft.raw_html);
      if (draft.source_url) setSourceUrl(draft.source_url);
      if (draft.title) {
        setTitle(draft.title);
        setTitleDirty(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [draftId]);

  // Grow the editor to fit its content so it never scrolls independently — the
  // page scrolls instead, which keeps the caret reachable above the dock.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || mode !== "markdown") return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [body, mode]);

  // Apply a queued (canonical) selection after the textarea re-renders with the
  // re-decorated value — mapped into decorated coords so markers don't offset it.
  useLayoutEffect(() => {
    const p = pendingSelRef.current;
    if (!p) return;
    pendingSelRef.current = null;
    const el = bodyRef.current;
    if (!el) return;
    const map = decorated.map;
    const toDec = (c: number) => map[Math.max(0, Math.min(c, map.length - 1))];
    el.focus();
    el.setSelectionRange(toDec(p.start), toDec(p.end));
    // Depend on `hist` too: a presentation-only edit can leave the value (and so
    // `decorated`) unchanged while a pending caret still needs re-applying.
  }, [hist, decorated]);

  // Keep the dock above the on-screen keyboard on platforms (iOS) where it
  // overlays rather than resizing the layout viewport.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onChange = () => {
      const overlap = window.innerHeight - vv.height - vv.offsetTop;
      setKbOffset(Math.max(0, Math.round(overlap)));
      // The keyboard just appeared/resized — re-check the caret against the
      // smaller viewport (after the dock repositions).
      requestAnimationFrame(() => keepCaretVisible(bodyRef.current, dockRef.current));
    };
    vv.addEventListener("resize", onChange);
    vv.addEventListener("scroll", onChange);
    onChange();
    return () => {
      vv.removeEventListener("resize", onChange);
      vv.removeEventListener("scroll", onChange);
    };
  }, []);

  // Keep the caret in view on every caret move while editing. `selectionchange`
  // (unlike React's onSelect) fires for clicks, arrow keys, typing AND our own
  // programmatic setSelectionRange — so it's the single driver. Coalesced via rAF.
  useEffect(() => {
    if (!engaged) return;
    let raf = 0;
    const handler = () => {
      if (document.activeElement !== bodyRef.current) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => keepCaretVisible(bodyRef.current, dockRef.current));
    };
    document.addEventListener("selectionchange", handler);
    return () => {
      document.removeEventListener("selectionchange", handler);
      cancelAnimationFrame(raf);
    };
  }, [engaged]);

  // Auto-suggest the title from the first line until the user edits it.
  // Derived (not stored) so we never setState during render/effects.
  const displayTitle = titleDirty ? title : suggestTitleFromBody(body);

  // --- history-aware mutation -----------------------------------------------

  // Fold a new body snapshot into the history. Typing coalesces into bursts;
  // discrete ops (cut/paste/delete/dock edits) each form their own undo step.
  function commit(next: Snapshot, kind: "type" | "op") {
    const now = Date.now();
    const coalesce =
      kind === "type" && lastEditRef.current.kind === "type" && now - lastEditRef.current.at < COALESCE_MS;
    lastEditRef.current = { at: now, kind };
    setHist((h) => record(h, next, coalesce));
  }

  // Replace [range] with `insert`, record it, and queue the caret after it.
  function replaceRange(range: Sel, insert: string) {
    const next = body.slice(0, range.start) + insert + body.slice(range.end);
    const caret = range.start + insert.length;
    pendingSelRef.current = { start: caret, end: caret };
    commit({ value: next, selStart: caret, selEnd: caret }, "op");
  }

  // The textarea's LIVE caret/selection, in CANONICAL coords (mapped back from the
  // decorated DOM offsets). Dock buttons preventDefault on press so focus/selection
  // never leave the textarea, and a textarea retains selectionStart/End even when
  // blurred — so reading it at action time is the accurate source.
  function currentSel(): Sel {
    const el = bodyRef.current;
    if (!el) return { start: body.length, end: body.length };
    return { start: toCanonical(el.selectionStart), end: toCanonical(el.selectionEnd) };
  }

  // Move/extend the selection (canonical) without changing the value — mapped into
  // decorated coords for the DOM. NOT recorded (selection-undo is out of scope).
  function setSelection(s: Sel) {
    const el = bodyRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(toDecorated(s.start), toDecorated(s.end));
    }
  }

  // The range copy/cut/delete act on: the live selection, or the sentence under
  // the caret when nothing is selected.
  function selOrSentence(): Sel {
    const s = currentSel();
    if (s.start !== s.end) return s;
    return currentSentence(body, s.start);
  }

  // The textarea holds DECORATED text; strip markers back to canonical, map the
  // caret to canonical, and queue it so re-decoration re-places it correctly.
  function onBodyChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    if (composingRef.current) return; // wait for compositionend (IME)
    const ta = e.currentTarget;
    const value = stripMarkers(ta.value);
    const caret = toCanonicalOffset(ta.value, ta.selectionEnd);
    pendingSelRef.current = { start: caret, end: caret };
    commit({ value, selStart: caret, selEnd: caret }, "type");
  }

  // Capture pasted rich content: convert HTML -> Markdown for the editor and
  // stash the original HTML as the immutable archive. Plain-text pastes fall
  // through to the default (recorded by onChange).
  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const html = e.clipboardData.getData("text/html");
    if (!html || !html.trim()) return;
    e.preventDefault();
    replaceRange(currentSel(), htmlToMarkdown(html));
    setRawHtml(html);
  }

  // --- dock actions ----------------------------------------------------------

  function writeClipboard(text: string) {
    // Best-effort: a denied/absent clipboard must never throw or reject loudly.
    navigator.clipboard?.writeText?.(text)?.catch(() => {});
  }
  function doCopy() {
    const r = selOrSentence();
    writeClipboard(body.slice(r.start, r.end));
    setSelection(r); // reflect what was copied
  }
  function doCut() {
    const r = selOrSentence();
    writeClipboard(body.slice(r.start, r.end));
    replaceRange(r, "");
  }
  function doDelete() {
    replaceRange(selOrSentence(), "");
  }
  async function doPaste() {
    let md = "";
    let html: string | null = null;
    try {
      const clip = navigator.clipboard;
      if (clip?.read) {
        for (const item of await clip.read()) {
          if (item.types.includes("text/html")) {
            html = await (await item.getType("text/html")).text();
            break;
          }
        }
      }
      if (!html && clip?.readText) md = await clip.readText();
    } catch {
      return; // clipboard blocked (no gesture / denied) — no-op
    }
    if (html && html.trim()) {
      md = htmlToMarkdown(html);
      setRawHtml(html);
    }
    if (!md) return;
    replaceRange(currentSel(), md);
  }
  function doUndo() {
    const h = undoHistory(hist);
    if (h === hist) return;
    pendingSelRef.current = { start: h.present.selStart, end: h.present.selEnd };
    lastEditRef.current = { at: Date.now(), kind: "op" };
    setHist(h);
  }
  function doRedo() {
    const h = redoHistory(hist);
    if (h === hist) return;
    pendingSelRef.current = { start: h.present.selStart, end: h.present.selEnd };
    lastEditRef.current = { at: Date.now(), kind: "op" };
    setHist(h);
  }
  function navMarker(unit: "sentence" | "paragraph", dir: "next" | "prev") {
    const b = unit === "sentence" ? sentenceBoundaries(body) : paragraphBoundaries(body);
    setSelection(extendToBoundary(b, currentSel(), dir));
  }
  function navEdge(edge: "first" | "last") {
    setSelection(extendToDocEdge(body.length, currentSel(), edge));
  }

  // A presentation char in the decorated value: a marker glyph, or the
  // non-breaking presentation space we place right after ▪.
  function isDecorationChar(v: string, i: number): boolean {
    const ch = v[i];
    return (
      ch === SENTENCE_MARK ||
      ch === PARAGRAPH_MARK ||
      (ch === PRESENTATION_SPACE && v[i - 1] === SENTENCE_MARK)
    );
  }

  function onBodyKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Ctrl/⌘+Z undo · Ctrl/⌘+Shift+Z (or ⌘+Y) redo, for desktop keyboards.
    if (e.metaKey || e.ctrlKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        doUndo();
      } else if ((k === "z" && e.shiftKey) || k === "y") {
        e.preventDefault();
        doRedo();
      }
      return;
    }
    if (e.altKey || (e.key !== "Backspace" && e.key !== "Delete")) return;

    // Deleting INTO a presentation marker is meaningless (it just re-appears and
    // the controlled value resets the caret to the end). Redirect the delete to
    // real content: a sentence marker → delete the adjacent character; a paragraph
    // marker → delete the whitespace after it (collapse the paragraph break).
    const el = bodyRef.current;
    if (!el || el.selectionStart !== el.selectionEnd) return; // only a collapsed caret
    const v = el.value;
    const d = el.selectionStart;
    const back = e.key === "Backspace";
    const targetIdx = back ? d - 1 : d;
    if (targetIdx < 0 || targetIdx >= v.length || !isDecorationChar(v, targetIdx)) return;

    e.preventDefault();
    const markIdx = v[targetIdx] === PRESENTATION_SPACE ? targetIdx - 1 : targetIdx;
    const c = toCanonical(d);
    if (v[markIdx] === PARAGRAPH_MARK) {
      let end = c;
      while (end < body.length && /\s/.test(body[end])) end++;
      if (end > c) replaceRange({ start: c, end }, "");
      else setSelection({ start: c, end: c });
    } else if (back) {
      if (c > 0) replaceRange({ start: c - 1, end: c }, "");
      else setSelection({ start: 0, end: 0 });
    } else if (c < body.length) {
      replaceRange({ start: c, end: c + 1 }, "");
    } else {
      setSelection({ start: c, end: c });
    }
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      const bodyMarkdown = body;

      if (!bodyMarkdown.trim() && !(rawHtml && rawHtml.trim())) {
        setError("Nothing to save — add some content first.");
        setSaving(false);
        return;
      }

      const finalTitle =
        displayTitle.trim() || suggestTitleFromBody(bodyMarkdown) || "Untitled snippet";

      if (isEdit) {
        // speech_text / raw_html are deliberately NOT sent: with their tabs
        // gone the editor never changes them, so existing values are preserved.
        const payload: Record<string, unknown> = {
          title: finalTitle,
          body_markdown: bodyMarkdown,
        };
        const res = await apiFetch(`/api/snippets/${initial!.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error("save failed");
        router.push(`/snippets/${initial!.id}`);
      } else {
        const res = await apiFetch("/api/snippets", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: finalTitle,
            body_markdown: bodyMarkdown,
            raw_html: rawHtml,
            source_url: sourceUrl,
          }),
        });
        if (!res.ok) throw new Error("save failed");
        const { snippet } = await res.json();
        router.push(`/snippets/${snippet.id}`);
      }
      // Metadata only: create vs edit. Never the title/body/source.
      trackEvent("snippet.saved", { mode: isEdit ? "edit" : "create" });
      router.refresh();
    } catch {
      setError("Couldn't save. Try again.");
      setSaving(false);
    }
  }

  function handleCancel() {
    if (isEdit) router.push(`/snippets/${initial!.id}`);
    else router.push("/");
  }

  const MODES: { key: Mode; label: string }[] = [
    { key: "markdown", label: "Markdown" },
    { key: "preview", label: "Preview" },
  ];

  const editRow: DockButton[] = [
    { key: "copy", label: "Copy", testid: "dock-copy", onAction: doCopy, icon: <Copy /> },
    { key: "cut", label: "Cut", testid: "dock-cut", onAction: doCut, icon: <Cut /> },
    { key: "delete", label: "Delete sentence", testid: "dock-delete", onAction: doDelete, icon: <Trash /> },
    { key: "paste", label: "Paste", testid: "dock-paste", onAction: () => void doPaste(), icon: <Paste /> },
    { key: "undo", label: "Undo", testid: "dock-undo", onAction: doUndo, icon: <Undo />, disabled: !canUndo(hist) },
    { key: "redo", label: "Redo", testid: "dock-redo", onAction: doRedo, icon: <Redo />, disabled: !canRedo(hist) },
  ];
  const navRow: DockButton[] = [
    { key: "prev-sentence", label: "Previous sentence", testid: "dock-prev-sentence", glyph: "‹", onAction: () => navMarker("sentence", "prev") },
    { key: "next-sentence", label: "Next sentence", testid: "dock-next-sentence", glyph: "›", onAction: () => navMarker("sentence", "next") },
    { key: "prev-paragraph", label: "Previous paragraph", testid: "dock-prev-paragraph", glyph: "«", onAction: () => navMarker("paragraph", "prev") },
    { key: "next-paragraph", label: "Next paragraph", testid: "dock-next-paragraph", glyph: "»", onAction: () => navMarker("paragraph", "next") },
    { key: "first", label: "First marker", testid: "dock-first", icon: <ToTop />, onAction: () => navEdge("first") },
    { key: "last", label: "Last marker", testid: "dock-last", icon: <ToBottom />, onAction: () => navEdge("last") },
  ];

  return (
    <>
      {/* Action bar (Save/Cancel) at the top of the editor. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12 }}>
        <button type="button" onClick={handleCancel} disabled={saving} data-testid="snippet-cancel" className="btn btn-ghost">
          Cancel
        </button>
        <button type="button" onClick={handleSave} disabled={saving} data-testid="snippet-save" className="btn btn-brass">
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {error && <p style={{ marginBottom: 8, fontSize: 14, color: "var(--danger)" }}>{error}</p>}

      <input
        type="text"
        value={displayTitle}
        onChange={(e) => {
          setTitle(e.target.value);
          setTitleDirty(true);
        }}
        placeholder="Title"
        data-testid="snippet-title-input"
        className="field"
        style={{ fontSize: 17, fontWeight: 600 }}
      />

      {sourceUrl && (
        <p style={{ marginTop: 8, fontSize: 12, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          Source: {sourceUrl}
        </p>
      )}

      {/* Markdown editor / live preview */}
      <div style={{ display: "inline-flex", gap: 2, marginTop: 16, marginBottom: 8, border: "1px solid var(--rule)", borderRadius: 2, padding: 2 }}>
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            data-testid={`format-${m.key}`}
            onClick={() => setMode(m.key)}
            style={{
              borderRadius: 1,
              padding: "5px 12px",
              fontSize: 13,
              fontWeight: 500,
              background: mode === m.key ? "var(--accent)" : "transparent",
              color: mode === m.key ? "#f7f1e5" : "var(--ink-soft)",
            }}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === "markdown" && (
        // Marker-only backdrop overlay: a transparent <textarea> sits over a <pre>
        // that paints the SAME decorated text, with the ▪/¶ break markers in bronze
        // (renderMarkerHtml). The textarea owns all editing (caret — bronze via
        // caret-color — selection, IME, paste); the <pre> only colours the markers.
        // Both layers hold identical decorated text and identical wrapping CSS, and
        // only single break-safe glyphs are spanned, so they can't drift (the old
        // Prism overlay drifted because it spanned long words under break-words).
        <div className="relative">
          <pre
            aria-hidden="true"
            data-testid="editor-backdrop"
            className="editor-backdrop pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre-wrap break-words px-3 py-2 font-mono"
            style={{ fontSize: 13, lineHeight: 1.5, borderRadius: 2, border: "1px solid var(--rule)", background: "var(--surface)", color: "var(--ink)" }}
            dangerouslySetInnerHTML={{
              __html: decorated.text
                ? renderMarkerHtml(decorated.text)
                : `<span style="color:var(--muted)">${BODY_PLACEHOLDER}</span>`,
            }}
          />
          <textarea
            ref={bodyRef}
            value={decorated.text}
            onChange={onBodyChange}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(e) => {
              composingRef.current = false;
              onBodyChange(e as unknown as React.ChangeEvent<HTMLTextAreaElement>);
            }}
            onPaste={handlePaste}
            onKeyDown={onBodyKeyDown}
            onFocus={() => setEngaged(true)}
            onBlur={() => setEngaged(false)}
            spellCheck={false}
            data-testid="snippet-body-input"
            style={{
              minHeight: "18rem",
              borderRadius: 2,
              border: "1px solid transparent",
              background: "transparent",
              caretColor: "var(--accent)",
              color: "transparent",
              fontSize: 13,
              lineHeight: 1.5,
              // Leave room so the docked toolbar never covers the last lines.
              paddingBottom: engaged ? 120 : undefined,
            }}
            className="relative block w-full resize-none overflow-hidden whitespace-pre-wrap break-words px-3 py-2 font-mono focus:outline-none"
          />
        </div>
      )}

      {mode === "preview" && (
        <div
          data-testid="snippet-preview"
          className="prose"
          style={{ minHeight: "18rem", borderRadius: 2, border: "1px solid var(--rule)", background: "var(--surface)", padding: 14 }}
          dangerouslySetInnerHTML={{ __html: renderMarkdownClient(body) }}
        />
      )}

      {mode === "markdown" && engaged && (
        <EditorDock editRow={editRow} navRow={navRow} dockRef={dockRef} style={{ bottom: kbOffset }} />
      )}
    </>
  );
}
