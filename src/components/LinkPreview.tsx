"use client";

import { useState, useEffect } from "react";
import { extractFromUrlClient } from "@/lib/extract-client";
import type { ExtractedContent } from "@/lib/extract-client";

type Tab = "full" | "nojs" | "readability";

interface Props {
  url: string;
  onConfirm: (extracted: ExtractedContent | null) => Promise<void>;
  onCancel: () => void;
}

const TABS: { id: Tab; label: string }[] = [
  { id: "full", label: "Full page" },
  { id: "nojs", label: "No JS" },
  { id: "readability", label: "Readability" },
];

export default function LinkPreview({ url, onConfirm, onCancel }: Props) {
  const [tab, setTab] = useState<Tab>("readability");
  const [extracted, setExtracted] = useState<ExtractedContent | null>(null);
  const [extracting, setExtracting] = useState(true);
  const [extractError, setExtractError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setExtracting(true);
    setExtractError(null);
    setExtracted(null);
    extractFromUrlClient(url)
      .then(setExtracted)
      .catch((e: Error) => setExtractError(e.message))
      .finally(() => setExtracting(false));
  }, [url]);

  async function handleSave() {
    setSaving(true);
    try {
      await onConfirm(extracted);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="flex flex-col bg-white rounded-xl shadow-2xl w-[90vw] h-[85vh] max-w-5xl overflow-hidden">

        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-gray-200 shrink-0">
          <span className="text-sm text-gray-500 truncate flex-1">{url}</span>
          <button
            onClick={onCancel}
            className="text-gray-400 hover:text-gray-600 text-xl leading-none"
            aria-label="Close preview"
          >
            ×
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 shrink-0">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-4 py-2 text-sm font-medium transition-colors ${
                tab === id
                  ? "border-b-2 border-blue-600 text-blue-600"
                  : "text-gray-500 hover:text-gray-700"
              }`}
            >
              {label}
              {id === "readability" && extracting && (
                <span className="ml-1.5 text-xs text-gray-400">…</span>
              )}
            </button>
          ))}
        </div>

        {/* Content — all three panels stay mounted so iframes don't reload on tab switch */}
        <div className="flex-1 overflow-hidden relative">

          <div className={`absolute inset-0 ${tab === "full" ? "" : "hidden"}`}>
            <iframe
              src={url}
              className="w-full h-full border-0"
              title="Full page preview"
            />
          </div>

          <div className={`absolute inset-0 ${tab === "nojs" ? "" : "hidden"}`}>
            <iframe
              src={url}
              sandbox="allow-same-origin allow-forms allow-popups"
              className="w-full h-full border-0"
              title="No JS preview"
            />
          </div>

          <div className={`absolute inset-0 overflow-auto p-6 ${tab === "readability" ? "" : "hidden"}`}>
            {extracting && (
              <p className="text-sm text-gray-400">Extracting content…</p>
            )}
            {!extracting && extractError && (
              <div className="text-sm">
                <p className="font-medium text-red-600">Could not extract content</p>
                <p className="text-gray-500 mt-1">{extractError}</p>
                <p className="text-gray-400 mt-3">
                  The link will still be saved — just without extracted text.
                </p>
              </div>
            )}
            {!extracting && extracted && (
              <>
                {extracted.cover_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={extracted.cover_url}
                    alt=""
                    className="w-full max-h-48 object-cover rounded-lg mb-4"
                  />
                )}
                <h1 className="text-xl font-bold text-gray-900 mb-1">{extracted.title}</h1>
                {extracted.excerpt && (
                  <p className="text-sm text-gray-500 italic mb-4">{extracted.excerpt}</p>
                )}
                <div
                  className="text-sm leading-relaxed text-gray-800
                    [&_p]:mb-3 [&_h1]:text-lg [&_h1]:font-bold [&_h1]:mt-4
                    [&_h2]:font-semibold [&_h2]:mt-4 [&_h3]:font-semibold [&_h3]:mt-3
                    [&_a]:text-blue-600 [&_a]:underline
                    [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3
                    [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3
                    [&_li]:mb-1
                    [&_blockquote]:border-l-4 [&_blockquote]:border-gray-200
                    [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-gray-600
                    [&_pre]:bg-gray-100 [&_pre]:rounded [&_pre]:p-3 [&_pre]:overflow-auto [&_pre]:text-xs
                    [&_code]:bg-gray-100 [&_code]:rounded [&_code]:px-1
                    [&_img]:max-w-full [&_img]:rounded
                    [&_hr]:border-gray-200 [&_hr]:my-4"
                  dangerouslySetInnerHTML={{ __html: extracted.content_html }}
                />
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200 shrink-0">
          <p className="text-xs text-gray-400">
            {tab !== "readability"
              ? "Blank preview? The site may block embedding."
              : extractError
              ? "Link will be saved without extracted text."
              : extracting
              ? "Extracting…"
              : "Readability output will be saved."}
          </p>
          <div className="flex gap-2">
            <button
              onClick={onCancel}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || extracting}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-blue-700 transition-colors"
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
