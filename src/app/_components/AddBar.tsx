"use client";

import React, { useState } from "react";
import { useStore } from "@/proto/mock/store";
import { Plus } from "./icons";

export function AddBar() {
  const store = useStore();
  const [url, setUrl] = useState("");

  const save = async () => {
    const v = url.trim();
    if (!v) return;
    setUrl("");
    await store.addLink(v);
  };

  return (
    <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
      <input
        className="field"
        placeholder="Paste a link to read later…"
        value={url}
        inputMode="url"
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && save()}
        disabled={store.addingLink}
      />
      <button
        className="btn btn-brass"
        onClick={save}
        disabled={store.addingLink || !url.trim()}
        aria-label="Save link"
      >
        {store.addingLink ? "Saving…" : <Plus className="" />}
      </button>
    </div>
  );
}
