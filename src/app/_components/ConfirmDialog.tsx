"use client";

import React from "react";

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger,
  onResolve,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onResolve: (v: boolean) => void;
}) {
  return (
    <>
      <div className="scrim" onClick={() => onResolve(false)} />
      <div className="dialog" role="alertdialog" aria-label={title}>
        <div className="sheet-title">{title}</div>
        <p style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 18px" }}>
          {body}
        </p>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button className="btn btn-ghost" onClick={() => onResolve(false)}>
            Cancel
          </button>
          <button
            className={`btn ${danger ? "btn-danger" : "btn-brass"}`}
            onClick={() => onResolve(true)}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}
