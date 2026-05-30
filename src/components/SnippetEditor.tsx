"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { suggestTitleFromBody } from "@/lib/snippet-stats";

export interface EditorInitial {
  id: string;
  title: string;
  body_markdown: string;
  raw_html: string | null;
}

type Format = "markdown" | "html";

export default function SnippetEditor({ initial }: { initial?: EditorInitial }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isEdit = !!initial?.id;

  const [title, setTitle] = useState(initial?.title ?? "");
  const [titleDirty, setTitleDirty] = useState(!!initial?.title);
  const [body, setBody] = useState(initial?.body_markdown ?? "");
  const [rawHtml, setRawHtml] = useState<string | null>(initial?.raw_html ?? null);
  const [rawEdited, setRawEdited] = useState(false);
  const [format, setFormat] = useState<Format>("markdown");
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
      const res = await fetch(`/api/snippets/drafts/${draftId}`);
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

  function switchFormat(next: Format) {
    if (next === format) return;
    if (next === "markdown" && rawEdited && rawHtml != null) {
      // Re-derive the canonical markdown from the edited HTML.
      setBody(htmlToMarkdown(rawHtml));
    }
    setFormat(next);
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    try {
      // If the user last edited the HTML escape hatch, the markdown is derived
      // from it so markdown stays canonical.
      const bodyMarkdown =
        format === "html" && rawHtml != null ? htmlToMarkdown(rawHtml) : body;

      if (!bodyMarkdown.trim() && !(rawHtml && rawHtml.trim())) {
        setError("Nothing to save — add some content first.");
        setSaving(false);
        return;
      }

      const finalTitle =
        displayTitle.trim() || suggestTitleFromBody(bodyMarkdown) || "Untitled snippet";

      if (isEdit) {
        const payload: Record<string, unknown> = {
          title: finalTitle,
          body_markdown: bodyMarkdown,
        };
        if (rawEdited && rawHtml != null) payload.raw_html = rawHtml;
        const res = await fetch(`/api/snippets/${initial!.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error("save failed");
        router.push(`/snippets/${initial!.id}`);
      } else {
        const res = await fetch("/api/snippets", {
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

      {/* Markdown / raw-HTML escape hatch */}
      <div className="mt-4 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs">
        {(["markdown", "html"] as Format[]).map((f) => (
          <button
            key={f}
            type="button"
            data-testid={`format-${f}`}
            onClick={() => switchFormat(f)}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${
              format === f ? "bg-white text-gray-900 shadow-sm" : "text-gray-500"
            }`}
          >
            {f === "markdown" ? "Markdown" : "HTML source"}
          </button>
        ))}
      </div>

      {format === "markdown" ? (
        <textarea
          ref={bodyRef}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onPaste={handlePaste}
          placeholder="Paste or type your snippet… formatting from a paste is kept."
          data-testid="snippet-body-input"
          className="mt-2 h-72 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      ) : (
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
