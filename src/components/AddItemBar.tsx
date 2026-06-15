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
    <div>
      <form onSubmit={handleSubmit} style={{ display: "flex", gap: 8 }}>
        <input
          type="url"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Paste a link to read later…"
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
        <p style={{ marginTop: 6, fontSize: 12, color: "var(--danger)" }}>{error}</p>
      )}
    </div>
  );
}
