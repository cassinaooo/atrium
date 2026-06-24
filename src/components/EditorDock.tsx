"use client";

import React from "react";

// Bottom-pinned action dock for the passage editor. Two rows of equal-width
// buttons: edit actions (row 1) and cursor/selection navigation (row 2).
//
// The buttons deliberately `preventDefault` on pointer/mouse-down so pressing
// one never blurs the <textarea> (and never dismisses the mobile keyboard) —
// the caret/selection the action operates on stays put. Activation runs on
// click so keyboard (Enter/Space) still works for a11y.

export interface DockButton {
  key: string;
  label: string; // aria-label + title
  testid: string;
  onAction: () => void;
  disabled?: boolean;
  icon?: React.ReactNode; // edit row: an atrium icon
  glyph?: string; // nav row: a chevron/arrow glyph
}

function DockBtn({ b }: { b: DockButton }) {
  const keep = (e: React.SyntheticEvent) => {
    // Keep focus + selection in the textarea (don't let the button steal it).
    e.preventDefault();
  };
  return (
    <button
      type="button"
      data-testid={b.testid}
      aria-label={b.label}
      title={b.label}
      disabled={b.disabled}
      onMouseDown={keep}
      onPointerDown={keep}
      onClick={b.onAction}
      className="editor-dock-btn"
    >
      {b.icon ?? <span className="editor-dock-glyph">{b.glyph}</span>}
    </button>
  );
}

export default function EditorDock({
  editRow,
  navRow,
  style,
  dockRef,
}: {
  editRow: DockButton[];
  navRow: DockButton[];
  style?: React.CSSProperties;
  dockRef?: React.RefObject<HTMLDivElement | null>;
}) {
  return (
    <div ref={dockRef} className="editor-dock" data-testid="editor-dock" style={style} role="toolbar" aria-label="Editor actions">
      <div className="editor-dock-row">
        {editRow.map((b) => (
          <DockBtn key={b.key} b={b} />
        ))}
      </div>
      <div className="editor-dock-row">
        {navRow.map((b) => (
          <DockBtn key={b.key} b={b} />
        ))}
      </div>
    </div>
  );
}
