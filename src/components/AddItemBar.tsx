"use client";

import { useEffect, useState } from "react";
import { useItems } from "@/context/ItemsContext";
import { getLinksEnabled, LINKS_FLAG_CHANGED_EVENT } from "@/lib/links-flag";
import { Plus } from "./atrium-icons";

// Add-link bar, pinned under the Collection header (a saved link becomes an
// "Article" in the merged list). Atrium styling; the masthead is the only sticky
// element so this sits in normal flow.
export default function AddItemBar() {
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { addLink, view } = useItems();

  // Link-saving is behind the on-device "Links" feature flag (Settings →
  // FEATURES), default OFF while the feature isn't ready. Start hidden so SSR and
  // the first client render agree; read the stored flag on mount and stay in sync
  // if it changes live. See src/lib/links-flag.ts.
  const [linksEnabled, setLinksEnabled] = useState(false);
  useEffect(() => {
    const sync = () => setLinksEnabled(getLinksEnabled());
    sync();
    window.addEventListener(LINKS_FLAG_CHANGED_EVENT, sync);
    // A change from another tab/profile lands via the native storage event.
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(LINKS_FLAG_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  if (view === "archived" || !linksEnabled) return null;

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
      setError("Couldn't save article. Try again.");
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
          placeholder="Paste a link to save the article…"
          aria-label="Paste a link to save the article"
          className="field"
          disabled={saving}
        />
        <button
          type="submit"
          disabled={saving || !url.trim()}
          className="btn btn-brass"
          aria-label="Save article"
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
