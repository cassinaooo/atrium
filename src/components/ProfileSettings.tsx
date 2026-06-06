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
    <form onSubmit={save} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="profile-name" className="text-sm font-medium text-gray-700">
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
          className="rounded-lg border border-gray-300 px-3 py-2 text-gray-900 focus:border-blue-500 focus:outline-none"
        />
        <p className="text-xs text-gray-400">
          Shown to people you share with. {email && `Signed in as ${email}.`}
        </p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          data-testid="profile-save"
          disabled={!trimmed || saving || !dirty}
          className="self-start rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        {saved && (
          <span data-testid="profile-saved" className="text-sm text-green-600">
            Saved
          </span>
        )}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </form>
  );
}
