"use client";

import { useState } from "react";
import { useItems } from "@/context/ItemsContext";
import LinkPreview from "@/components/LinkPreview";
import type { ExtractedContent } from "@/lib/extract-client";

export default function AddItemBar() {
  const [url, setUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addLink } = useItems();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setPreviewUrl(url.trim());
    setError(null);
  }

  async function handleConfirm(extracted: ExtractedContent | null) {
    setSaving(true);
    setError(null);
    try {
      await addLink(previewUrl!, extracted);
      setUrl("");
      setPreviewUrl(null);
    } catch {
      setError("Couldn't save link. Try again.");
      setPreviewUrl(null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {previewUrl && (
        <LinkPreview
          url={previewUrl}
          onConfirm={handleConfirm}
          onCancel={() => setPreviewUrl(null)}
        />
      )}

      <div className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Paste a URL to save…"
            className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            disabled={saving}
          />
          <button
            type="submit"
            disabled={saving || !url.trim()}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-blue-700 transition-colors"
          >
            {saving ? "Saving…" : "Preview"}
          </button>
        </form>
        {error && (
          <p className="mt-1 text-xs text-red-600">{error}</p>
        )}
      </div>
    </>
  );
}
