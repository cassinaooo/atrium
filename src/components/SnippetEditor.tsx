"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Prism from "prismjs";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-markdown";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { suggestTitleFromBody } from "@/lib/snippet-stats";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";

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

// markdown = edit (syntax-highlighted) · preview = live render.
// (Speech-override and raw-HTML tabs were removed as low-value; speech_text
// and raw_html stay in the schema/API — existing overrides are preserved by
// simply not sending the fields on save.)
type Mode = "markdown" | "preview";

const BODY_PLACEHOLDER = "Paste or type your snippet… formatting from a paste is kept.";

function highlightMarkdown(code: string): string {
  if (!code) {
    return `<span style="color:#9ca3af">${BODY_PLACEHOLDER}</span>`;
  }
  // Prism escapes the input, so the output is safe to inject as markup.
  return Prism.highlight(code, Prism.languages.markdown, "markdown");
}

export default function SnippetEditor({ initial }: { initial?: EditorInitial }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isEdit = !!initial?.id;

  const [title, setTitle] = useState(initial?.title ?? "");
  const [titleDirty, setTitleDirty] = useState(!!initial?.title);
  const [body, setBody] = useState(initial?.body_markdown ?? "");
  const [rawHtml, setRawHtml] = useState<string | null>(initial?.raw_html ?? null);
  const [mode, setMode] = useState<Mode>("markdown");
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);


  const bodyRef = useRef<HTMLTextAreaElement>(null);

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
      setBody(draft.body_markdown ?? "");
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

  // Grow the markdown editor to fit its content so it never scrolls
  // independently — this keeps the highlight overlay perfectly aligned (no
  // scrollbar to shift wrapping) and lets the page scroll instead.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || mode !== "markdown") return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [body, mode]);

  // Auto-suggest the title from the first line until the user edits it.
  // Derived (not stored) so we never setState during render/effects.
  const displayTitle = titleDirty ? title : suggestTitleFromBody(body);


  // Capture pasted rich content: convert HTML -> Markdown for the editor and
  // stash the original HTML as the immutable archive.
  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const html = e.clipboardData.getData("text/html");
    if (!html || !html.trim()) return; // plain text -> default paste, raw_html stays null
    e.preventDefault();
    const md = htmlToMarkdown(html);
    const el = bodyRef.current;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    const next = body.slice(0, start) + md + body.slice(end);
    setBody(next);
    setRawHtml(html);
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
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

  return (
    <>
      {/* Action bar (Save/Cancel) at the top of the editor. The docked player is
          reading-screen only, so nothing covers these. */}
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
        style={{ fontSize: 19, fontWeight: 600 }}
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
            onClick={() => switchMode(m.key)}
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
        // Highlight overlay: a Prism-coloured <pre> sits behind a transparent
        // <textarea>. The textarea keeps all real editing behaviour (caret,
        // selection, paste); the <pre> just paints the syntax colours.
        <div className="relative">
          {/* The Prism-coloured <pre> carries the surface background + the visible
              text; the <textarea> on top is TRANSPARENT (bg + text) so the overlay
              shows through — only its caret + selection are visible. (An opaque
              textarea bg would hide the overlay = white-on-white.) */}
          <pre
            aria-hidden="true"
            data-testid="snippet-md-highlight"
            className="snippet-md-highlight pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm leading-5"
            style={{ borderRadius: 2, border: "1px solid var(--rule)", background: "var(--surface)", color: "var(--ink)" }}
            dangerouslySetInnerHTML={{ __html: highlightMarkdown(body) }}
          />
          <textarea
            ref={bodyRef}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onPaste={handlePaste}
            spellCheck={false}
            data-testid="snippet-body-input"
            style={{ minHeight: "18rem", borderRadius: 2, border: "1px solid transparent", background: "transparent", caretColor: "var(--ink)", color: "transparent" }}
            className="relative block w-full resize-none overflow-hidden whitespace-pre-wrap break-words px-3 py-2 font-mono text-sm leading-5 focus:outline-none"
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
    </>
  );
}
