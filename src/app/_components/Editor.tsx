"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/proto/mock/store";
import { renderMarkdown } from "@/proto/mock/markdown";
import { Back } from "./icons";

export function Editor({ id }: { id?: string }) {
  const store = useStore();
  const router = useRouter();
  const existing = id ? store.getItem(id) : undefined;

  const [title, setTitle] = useState(existing?.title ?? "");
  const [body, setBody] = useState(existing?.bodyMarkdown ?? "");
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [saving, setSaving] = useState(false);

  const dirty = title !== (existing?.title ?? "") || body !== (existing?.bodyMarkdown ?? "");
  const previewHtml = useMemo(() => renderMarkdown(body || "_Nothing to preview yet._"), [body]);

  const save = async () => {
    setSaving(true);
    if (id && existing) {
      await store.saveText(id, { title: title || "Untitled", bodyMarkdown: body });
      router.push(`/read/${id}`);
    } else {
      const newId = await store.createText({ title: title || "Untitled", bodyMarkdown: body });
      router.replace(`/read/${newId}`);
    }
  };

  return (
    <div className="screen">
      <header className="masthead">
        <button className="icon-btn" onClick={() => router.back()} aria-label="Back">
          <Back className="" />
        </button>
        <span className="wordmark" style={{ fontSize: 13 }}>
          {id ? "Edit" : "New passage"}
        </span>
        <button className="btn btn-brass" style={{ padding: "7px 14px" }} onClick={save} disabled={saving || (!!id && !dirty)}>
          {saving ? "Saving…" : "Save"}
        </button>
      </header>

      <main className="content">
        <input
          className="field"
          style={{ fontFamily: "var(--font-display)", fontSize: 19, marginBottom: 12 }}
          placeholder="Title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />

        <div className="filter" style={{ marginBottom: 8 }}>
          <button data-active={tab === "write"} onClick={() => setTab("write")}>
            Write
          </button>
          <button data-active={tab === "preview"} onClick={() => setTab("preview")}>
            Preview
          </button>
        </div>

        {tab === "write" ? (
          <textarea
            className="field"
            rows={16}
            style={{ fontFamily: "var(--font-spectral), monospace", fontSize: 15 }}
            placeholder="Write or paste markdown…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        ) : (
          <div className="prose" dangerouslySetInnerHTML={{ __html: previewHtml }} />
        )}
      </main>
    </div>
  );
}
