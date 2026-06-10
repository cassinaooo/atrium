"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Prism from "prismjs";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-markdown";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { suggestTitleFromBody } from "@/lib/snippet-stats";
import { trackEvent, breadcrumb } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";

// ⚠️ TEMPORARY — bug-discovery diagnostics only (paired with /api/diag/log).
// Leaves a Sentry breadcrumb AND beacons the action to the server log so an
// editor action trail (esp. a paste's HTML shape) is reconstructable while we
// chase the paste-pipeline bug. Best-effort: never blocks or breaks the editor.
// Remove this + its call sites once the bug is understood.
function logAction(event: string, data?: Record<string, string | number | boolean>) {
  try {
    breadcrumb("editor", event, data);
  } catch {
    /* ignore */
  }
  try {
    void apiFetch("/api/diag/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, data }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}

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

  // ⚠️ TEMPORARY diagnostics: breadcrumb the editor opening so the action trail
  // has a clear starting point for the paste-pipeline repro. Once per mount.
  useEffect(() => {
    logAction("editor_open", { isEdit, initialBodyLength: initial?.body_markdown?.length ?? 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
      logAction("draft_loaded", {
        hasRawHtml: !!draft.raw_html,
        bodyLength: (draft.body_markdown ?? "").length,
      });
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
    const plain = e.clipboardData.getData("text/plain");
    if (!html || !html.trim()) {
      // Plain-text paste -> default behaviour, raw_html stays null. Still log the
      // shape so a "no HTML flavour" paste (e.g. a share/PDF copy) is visible.
      logAction("paste", { hasHtml: false, plainLength: plain?.length ?? 0 });
      return;
    }
    e.preventDefault();
    const md = htmlToMarkdown(html);
    // ⚠️ TEMPORARY diagnostics: length + a short preview of the HTML the paste
    // pipeline received, and of the markdown it produced. The FULL html is saved
    // verbatim to raw_html on Save (no cap) — that's the artifact to inspect.
    logAction("paste", {
      hasHtml: true,
      htmlLength: html.length,
      mdLength: md.length,
      htmlHead: html.slice(0, 600),
      htmlTail: html.slice(-300),
    });
    const el = bodyRef.current;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    const next = body.slice(0, start) + md + body.slice(end);
    setBody(next);
    setRawHtml(html);
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    logAction("mode_switch", { from: mode, to: next });
    setMode(next);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    logAction("save_start", { isEdit, hasRawHtml: !!rawHtml, bodyLength: body.length });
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
      logAction("save_ok", { isEdit });
      router.refresh();
    } catch {
      logAction("save_fail", { isEdit });
      setError("Couldn't save. Try again.");
      setSaving(false);
    }
  }

  function handleCancel() {
    if (isEdit) router.push(`/snippets/${initial!.id}`);
    else router.push("/snippets");
  }

  const MODES: { key: Mode; label: string }[] = [
    { key: "markdown", label: "Markdown" },
    { key: "preview", label: "Preview" },
  ];

  return (
    <div className="flex-1 max-w-2xl w-full mx-auto p-4">
      {/* Sticky action bar. Save/Cancel live up here (not at the bottom) so the
          fixed MiniPlayer can never cover them — the bottom buttons were
          unreachable whenever audio was playing. */}
      <div className="sticky top-0 z-30 -mx-4 mb-3 flex items-center justify-between gap-2 border-b border-gray-200 bg-gray-50/95 px-4 py-2 backdrop-blur">
        <button
          type="button"
          onClick={handleCancel}
          disabled={saving}
          data-testid="snippet-cancel"
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          data-testid="snippet-save"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-blue-700"
        >
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}

      <input
        type="text"
        value={displayTitle}
        onChange={(e) => {
          setTitle(e.target.value);
          setTitleDirty(true);
        }}
        placeholder="Title"
        data-testid="snippet-title-input"
        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-base font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
      />

      {sourceUrl && (
        <p className="mt-2 truncate text-xs text-gray-400">Source: {sourceUrl}</p>
      )}

      {/* Markdown editor / live preview / raw-HTML escape hatch */}
      <div className="mt-4 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            data-testid={`format-${m.key}`}
            onClick={() => switchMode(m.key)}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${
              mode === m.key ? "bg-white text-gray-900 shadow-sm" : "text-gray-500"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {mode === "markdown" && (
        // Highlight overlay: a Prism-coloured <pre> sits behind a transparent
        // <textarea>. The textarea keeps all real editing behaviour (caret,
        // selection, paste); the <pre> just paints the syntax colours.
        <div className="relative mt-2">
          <pre
            aria-hidden="true"
            data-testid="snippet-md-highlight"
            className="snippet-md-highlight pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre-wrap break-words rounded-lg border border-transparent px-3 py-2 font-mono text-sm leading-5 text-gray-800"
            dangerouslySetInnerHTML={{ __html: highlightMarkdown(body) }}
          />
          <textarea
            ref={bodyRef}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onPaste={handlePaste}
            spellCheck={false}
            data-testid="snippet-body-input"
            style={{ minHeight: "18rem" }}
            className="relative block w-full resize-none overflow-hidden whitespace-pre-wrap break-words rounded-lg border border-gray-300 bg-transparent px-3 py-2 font-mono text-sm leading-5 text-transparent caret-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      )}

      {mode === "preview" && (
        <div
          data-testid="snippet-preview"
          className="prose prose-sm mt-2 min-h-72 max-w-none rounded-lg border border-gray-200 bg-white p-3 text-gray-800 [&_a]:text-blue-600 [&_blockquote]:border-l-4 [&_blockquote]:border-gray-200 [&_blockquote]:pl-3 [&_blockquote]:text-gray-500 [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:my-2"
          dangerouslySetInnerHTML={{ __html: renderMarkdownClient(body) }}
        />
      )}



    </div>
  );
}
