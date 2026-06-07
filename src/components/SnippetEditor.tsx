"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Prism from "prismjs";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-markdown";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { markdownToSpeakableText } from "@/lib/speakable-text";
import { suggestTitleFromBody } from "@/lib/snippet-stats";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";

export interface EditorInitial {
  id: string;
  title: string;
  body_markdown: string;
  speech_text: string | null;
  raw_html: string | null;
}

// markdown = edit (syntax-highlighted) · preview = live render
// speech = what TTS reads aloud (editable override) · html = escape hatch
type Mode = "markdown" | "preview" | "speech" | "html";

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
  // Spoken-text override. Until the user edits it (or hits Regenerate), the
  // Speech panel shows text derived live from the markdown; once "dirty" it's
  // an explicit override that gets persisted (mirrors the title pattern).
  const [speechText, setSpeechText] = useState(initial?.speech_text ?? "");
  const [speechDirty, setSpeechDirty] = useState(!!initial?.speech_text);
  const [rawHtml, setRawHtml] = useState<string | null>(initial?.raw_html ?? null);
  const [rawEdited, setRawEdited] = useState(false);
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

  // What the Speech panel shows: the explicit override once edited, otherwise
  // text derived live from the current markdown.
  const displaySpeech = speechDirty ? speechText : markdownToSpeakableText(body);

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
    // Leaving the HTML escape hatch after edits: re-derive canonical markdown
    // so both the editor and the preview reflect the HTML changes.
    if ((next === "markdown" || next === "preview") && rawEdited && rawHtml != null) {
      setBody(htmlToMarkdown(rawHtml));
    }
    setMode(next);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      // If the user last edited the HTML escape hatch, the markdown is derived
      // from it so markdown stays canonical.
      const bodyMarkdown =
        mode === "html" && rawHtml != null ? htmlToMarkdown(rawHtml) : body;

      if (!bodyMarkdown.trim() && !(rawHtml && rawHtml.trim())) {
        setError("Nothing to save — add some content first.");
        setSaving(false);
        return;
      }

      const finalTitle =
        displayTitle.trim() || suggestTitleFromBody(bodyMarkdown) || "Untitled snippet";

      // Persist the override if the user tuned it; otherwise clear it (null)
      // so TTS keeps deriving from the markdown as the body changes.
      const speechPayload = speechDirty ? displaySpeech : null;

      if (isEdit) {
        const payload: Record<string, unknown> = {
          title: finalTitle,
          body_markdown: bodyMarkdown,
          speech_text: speechPayload,
        };
        if (rawEdited && rawHtml != null) payload.raw_html = rawHtml;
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
            speech_text: speechPayload,
            raw_html: rawHtml,
            source_url: sourceUrl,
          }),
        });
        if (!res.ok) throw new Error("save failed");
        const { snippet } = await res.json();
        router.push(`/snippets/${snippet.id}`);
      }
      // Metadata only: create vs edit, and whether the user hand-tuned the spoken
      // text. Never the title/body/source.
      trackEvent("snippet.saved", { mode: isEdit ? "edit" : "create", customSpeech: speechDirty });
      router.refresh();
    } catch {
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
    { key: "speech", label: "Speech" },
    { key: "html", label: "HTML source" },
  ];

  return (
    <div className="flex-1 max-w-2xl w-full mx-auto p-4">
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

      {mode === "speech" && (
        <div className="mt-2">
          <p className="mb-2 text-xs text-gray-500">
            This is exactly what the Play button reads aloud. Edit it to tune the
            spoken version, or regenerate it from the markdown.
          </p>
          <textarea
            value={displaySpeech}
            onChange={(e) => {
              setSpeechText(e.target.value);
              setSpeechDirty(true);
            }}
            placeholder="Spoken text…"
            data-testid="snippet-speech-input"
            className="h-72 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm leading-6 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="button"
            onClick={() => {
              // Regenerate = revert to the markdown-derived spoken text: clear the
              // override so it keeps tracking the body and saves speech_text: null
              // (displaySpeech shows the live derivation while not dirty; editing
              // the textarea re-establishes an override). Previously this set
              // speechDirty=true, which froze the derived text as an override so it
              // no longer tracked later body edits.
              setSpeechText("");
              setSpeechDirty(false);
            }}
            data-testid="snippet-speech-regenerate"
            className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            ↻ Regenerate from Markdown
          </button>
        </div>
      )}

      {mode === "html" && (
        <textarea
          value={rawHtml ?? ""}
          onChange={(e) => {
            setRawHtml(e.target.value);
            setRawEdited(true);
          }}
          placeholder="<p>Edit the raw HTML source…</p>"
          data-testid="snippet-rawhtml-input"
          className="mt-2 h-72 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      )}

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          data-testid="snippet-save"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-blue-700"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={handleCancel}
          disabled={saving}
          data-testid="snippet-cancel"
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
