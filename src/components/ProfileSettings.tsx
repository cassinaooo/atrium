"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api-fetch";

// Profile section of Settings. For now: change the display name only.
export default function ProfileSettings({
  initialName,
  email,
}: {
  initialName: string;
  email: string;
}) {
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = name.trim();
  const dirty = trimmed !== initialName.trim();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!trimmed || saving) return;
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const res = await apiFetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) throw new Error("save failed");
      setSaved(true);
    } catch {
      setError("Couldn't save — try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <label htmlFor="profile-name" className="label">
        Display name
      </label>
      <input
        id="profile-name"
        data-testid="profile-name-input"
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setSaved(false);
        }}
        maxLength={100}
        className="field"
      />
      <p style={{ fontSize: 12, color: "var(--muted)" }}>
        Shown to people you share with. {email && `Signed in as ${email}.`}
      </p>
      {/* Save anchored bottom-left of the section (consistent with Notifications). */}
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <button
          type="submit"
          data-testid="profile-save"
          disabled={!trimmed || saving || !dirty}
          className="btn btn-brass"
        >
          {saving ? "…" : "Save"}
        </button>
        {saved && (
          <span role="status" data-testid="profile-saved" style={{ fontSize: 13, color: "var(--accent)", whiteSpace: "nowrap" }}>
            Saved
          </span>
        )}
        {error && <span role="alert" style={{ fontSize: 13, color: "var(--danger)" }}>{error}</span>}
      </div>
    </form>
  );
}
