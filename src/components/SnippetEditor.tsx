"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Prism from "prismjs";
import "prismjs/components/prism-markup";
import "prismjs/components/prism-markdown";
import { htmlToMarkdown } from "@/lib/html-to-markdown";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { markdownToSpeakableText } from "@/lib/speakable-text";
import { readingMarkdown } from "@/lib/reading-markdown";
import { REFINE_PROMPT_VERSION } from "@/lib/refine-prompt";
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

  // "Refine with LLM" (Speech tab). The accepted refinement is persisted
  // immediately on Accept (its own PATCH — independent of Save), so the modal
  // flow is self-contained: refine -> preview -> accept/discard.
  const [refinedMarkdown, setRefinedMarkdown] = useState<string | null>(
    initial?.refined_markdown ?? null
  );
  const [refineOpen, setRefineOpen] = useState(false);
  const [refineBusy, setRefineBusy] = useState(false);
  const [refineError, setRefineError] = useState<string | null>(null);
  const [refineInstructions, setRefineInstructions] = useState("");
  const [refinePreview, setRefinePreview] = useState<string | null>(null);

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

  // What the Speech panel shows: the explicit override once edited, otherwise
  // text derived live from the ACTIVELY-READ markdown — the accepted LLM
  // refinement when one exists, else the current body (same rule as playback,
  // see reading-markdown.ts).
  const displaySpeech = speechDirty
    ? speechText
    : markdownToSpeakableText(readingMarkdown({ body_markdown: body, refined_markdown: refinedMarkdown }));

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
    // Leaving the HTML escape hatch after edits: re-derive canonical markdown
    // so both the editor and the preview reflect the HTML changes.
    if ((next === "markdown" || next === "preview") && rawEdited && rawHtml != null) {
      setBody(htmlToMarkdown(rawHtml));
    }
    setMode(next);
  }

  // Ask the server for a TTS-friendly refinement of the CANONICAL body.
  // Preview-only: nothing persists until Accept.
  async function handleRefineRun() {
    setRefineBusy(true);
    setRefineError(null);
    logAction("refine_start", { customInstructions: !!refineInstructions.trim() });
    try {
      const res = await apiFetch(`/api/snippets/${initial!.id}/refine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instructions: refineInstructions.trim() || undefined }),
      });
      if (!res.ok) throw new Error("refine failed");
      const json = await res.json();
      setRefinePreview(json.refined_markdown);
      logAction("refine_preview", { chars: json.refined_markdown.length });
    } catch {
      logAction("refine_fail", {});
      setRefineError("Refinement failed. Try again.");
    } finally {
      setRefineBusy(false);
    }
  }

  // Accept = persist the refinement right away (its own PATCH; body_markdown is
  // untouched). Playback + the view page pick it up immediately.
  async function handleRefineAccept() {
    if (refinePreview == null) return;
    setRefineBusy(true);
    setRefineError(null);
    try {
      const res = await apiFetch(`/api/snippets/${initial!.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refined_markdown: refinePreview,
          refine_prompt_version: REFINE_PROMPT_VERSION,
        }),
      });
      if (!res.ok) throw new Error("accept failed");
      setRefinedMarkdown(refinePreview);
      setRefinePreview(null);
      setRefineOpen(false);
      // Metadata only — never the content.
      trackEvent("snippet.refined", {
        promptVersion: REFINE_PROMPT_VERSION,
        customInstructions: !!refineInstructions.trim(),
      });
      // No router.refresh(): client state is authoritative on this screen, and
      // the view page does a fresh server read on navigation anyway. A refresh
      // here races (and aborts) an immediate navigation.
    } catch {
      setRefineError("Couldn't save the refinement. Try again.");
    } finally {
      setRefineBusy(false);
    }
  }

  // Revert = clear the stored refinement; the original body drives display +
  // audio again (and its previously generated audio is still cached).
  async function handleRefineRevert() {
    setRefineBusy(true);
    try {
      const res = await apiFetch(`/api/snippets/${initial!.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refined_markdown: null }),
      });
      if (!res.ok) throw new Error("revert failed");
      setRefinedMarkdown(null);
      logAction("refine_revert", {});
    } catch {
      setRefineError("Couldn't revert. Try again.");
    } finally {
      setRefineBusy(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    logAction("save_start", { isEdit, hasRawHtml: !!rawHtml, bodyLength: body.length });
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
    { key: "speech", label: "Speech" },
    { key: "html", label: "HTML source" },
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

          {/* Refine with LLM — only for saved snippets (the server refines the
              persisted canonical body). */}
          {isEdit && (
            <div className="mt-4 rounded-lg border border-gray-200 bg-white p-3">
              {refinedMarkdown ? (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-gray-600">
                    ✓ Refined version active — playback and the reading view use
                    it. The original text is untouched.
                  </p>
                  <button
                    type="button"
                    onClick={handleRefineRevert}
                    disabled={refineBusy}
                    data-testid="refine-revert"
                    className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    Revert to original
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-gray-500">
                    Let an LLM prep this snippet for listening — headers become
                    “Title: …”, code blocks get summarized, broken formatting is
                    repaired. Your words are never changed.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setRefineOpen(true);
                      setRefineError(null);
                      setRefinePreview(null);
                    }}
                    data-testid="snippet-refine"
                    className="shrink-0 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-700"
                  >
                    ✨ Refine with LLM
                  </button>
                </div>
              )}
              {refineError && !refineOpen && (
                <p className="mt-2 text-xs text-red-600">{refineError}</p>
              )}
            </div>
          )}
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

      {/* Refine-with-LLM modal: optional custom instructions -> preview ->
          accept/discard. z-50 sits above the MiniPlayer (z-40). */}
      {refineOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
          <div
            data-testid="refine-modal"
            className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-4 shadow-xl"
          >
            <h2 className="text-base font-semibold text-gray-900">Refine for listening</h2>

            {refinePreview == null ? (
              <>
                <p className="mt-1 text-xs text-gray-500">
                  The LLM prepares the snippet for text-to-speech: header cues,
                  code-block summaries, identifier shorthands, formatting repair.
                  Your prose is preserved verbatim. You’ll review the result
                  before anything is saved.
                </p>
                <label className="mt-3 block text-xs font-medium text-gray-700">
                  Extra instructions for this snippet (optional)
                </label>
                <textarea
                  value={refineInstructions}
                  onChange={(e) => setRefineInstructions(e.target.value)}
                  placeholder="e.g. Skip the footnotes section entirely."
                  data-testid="refine-instructions"
                  className="mt-1 h-20 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
                {refineError && <p className="mt-2 text-sm text-red-600">{refineError}</p>}
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRefineOpen(false)}
                    disabled={refineBusy}
                    data-testid="refine-cancel"
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleRefineRun}
                    disabled={refineBusy}
                    data-testid="refine-run"
                    className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-violet-700"
                  >
                    {refineBusy ? "Refining…" : "Refine"}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="mt-1 text-xs text-gray-500">
                  Review the refined version. Accept to use it for playback and
                  reading (your original text stays intact and you can revert
                  anytime), or discard to keep things as they are.
                </p>
                <pre
                  data-testid="refine-preview"
                  className="mt-3 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-gray-200 bg-gray-50 p-3 font-mono text-xs leading-5 text-gray-800"
                >
                  {refinePreview}
                </pre>
                {refineError && <p className="mt-2 text-sm text-red-600">{refineError}</p>}
                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setRefinePreview(null)}
                    disabled={refineBusy}
                    data-testid="refine-discard"
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={handleRefineAccept}
                    disabled={refineBusy}
                    data-testid="refine-accept"
                    className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-violet-700"
                  >
                    {refineBusy ? "Saving…" : "Accept"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
