"use client";

import { useState } from "react";
import { useItems } from "@/context/ItemsContext";
import { Plus } from "./atrium-icons";

// Add-link bar, pinned under the Collection header (a saved link becomes an
// "Article" in the merged list). Atrium styling; the masthead is the only sticky
// element so this sits in normal flow.
export default function AddItemBar() {
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addLink, view } = useItems();

  if (view === "archived") return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;

    setSaving(true);
    setError(null);
    try {
      await addLink(trimmed);
      setUrl("");
    } catch {
      setError("Couldn't save link. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    // The breathing room before the first card lives here (on the add-bar) rather
    // than as a list top-margin — so list pages without an add-bar sit closer to
    // the top bar.
    <div style={{ marginBottom: 12 }}>
      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8 }}>
        <input
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a link to read later…"
          aria-label="Paste a link to read later"
          className="field"
          disabled={saving}
        />
        <button
          type="submit"
          disabled={saving || !url.trim()}
          className="btn btn-brass"
          aria-label="Save link"
        >
          {saving ? "Saving…" : <Plus />}
        </button>
      </form>
      {error && (
        <p role="alert" style={{ marginTop: 6, fontSize: 12, color: "var(--danger)" }}>{error}</p>
      )}
    </div>
  );
}
