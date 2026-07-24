import React from "react";

// Atrium v2 icon set — a consistent front-view line family (1.5 stroke) plus a
// few filled transport glyphs. Ported from proto/atrium-v2. Presentational only.
type P = { className?: string };
// Icons are purely presentational — every control that renders one supplies its
// own accessible name (aria-label / visible text), so the glyph is hidden from
// assistive tech to avoid a redundant or bare-SVG announcement.
const S = (props: React.SVGProps<SVGSVGElement>) => (
  <svg aria-hidden="true" focusable="false" width={20} height={20} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" {...props} />
);

// Filled transport
export const Play = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <path d="M7 5.5v13l11-6.5z" />
  </S>
);
export const Pause = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <rect x="6.5" y="5.5" width="3.4" height="13" rx="0.4" />
    <rect x="14.1" y="5.5" width="3.4" height="13" rx="0.4" />
  </S>
);
export const Prev = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <path d="M8 6v12H6V6zM18 6v12l-9-6z" />
  </S>
);
export const Next = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <path d="M16 6v12h2V6zM6 6v12l9-6z" />
  </S>
);
export const Dots = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <circle cx="5" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="19" cy="12" r="1.7" />
  </S>
);
// Speaker with sound waves — the passage card's "listen" affordance. Hybrid of
// the filled family (solid cone, matching the Play/Pause transport weight) plus
// two stroked waves, so it drops into the filled play-chip cleanly.
export const Speaker = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <path d="M4 9.5h3.2L12 5.5v13l-4.8-4H4z" />
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      d="M15 9.2a4 4 0 0 1 0 5.6M17.6 7a7.5 7.5 0 0 1 0 10"
    />
  </S>
);

// Stroked line icons
const L = ({ className, children }: P & { children: React.ReactNode }) => (
  <S
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth={1.5}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </S>
);

export const Bookmark = ({ className }: P) => (
  <L className={className}>
    <path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z" />
  </L>
);
// Chain link — the article (link) thumbnail glyph. Two interlocking capsules.
export const Link = ({ className }: P) => (
  <L className={className}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </L>
);
export const Inbox = ({ className }: P) => (
  <L className={className}>
    <path d="M4 13l2.5-7h11L20 13" />
    <path d="M4 13v5h16v-5h-5a3 3 0 0 1-6 0H4z" />
  </L>
);
// front-view sliders (a control panel) — matches the card/context-menu family
export const Sliders = ({ className }: P) => (
  <L className={className}>
    <path d="M4 7h7M15 7h5" />
    <circle cx="13" cy="7" r="2" />
    <path d="M4 12h9M17 12h3" />
    <circle cx="15" cy="12" r="2" />
    <path d="M4 17h4M12 17h8" />
    <circle cx="10" cy="17" r="2" />
  </L>
);
export const Back = ({ className }: P) => (
  <L className={className}>
    <path d="M15 5l-7 7 7 7" />
  </L>
);
export const Share = ({ className }: P) => (
  <L className={className}>
    <path d="M12 15V4" />
    <path d="M8 8l4-4 4 4" />
    <path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
  </L>
);
// front-view box — the SAME glyph used for the Archive tab AND the card/passage
// context-menu "Archive" action, so the two never disagree.
export const ArchiveDown = ({ className }: P) => (
  <L className={className}>
    <rect x="4" y="5" width="16" height="4" rx="1" />
    <path d="M5 9v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
    <path d="M10 13h4" />
  </L>
);
export const Trash = ({ className }: P) => (
  <L className={className}>
    <path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" />
  </L>
);
export const Sparkle = ({ className }: P) => (
  <L className={className}>
    <path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z" />
    <path d="M18.5 4.5l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" />
  </L>
);
export const Restore = ({ className }: P) => (
  <L className={className}>
    <path d="M4 9a8 8 0 1 1-1 4" />
    <path d="M4 4v5h5" />
  </L>
);
// Download-for-offline: an arrow dropping into a tray. Used left of Edit in the
// reading view to warm the offline cache.
export const Download = ({ className }: P) => (
  <L className={className}>
    <path d="M12 4v10" />
    <path d="M8 11l4 4 4-4" />
    <path d="M5 19h14" />
  </L>
);
export const Plus = ({ className }: P) => (
  <L className={className}>
    <path d="M12 5v14M5 12h14" />
  </L>
);
export const Check = ({ className }: P) => (
  <L className={className}>
    <path d="M5 12l4.5 4.5L19 7" />
  </L>
);
export const X = ({ className }: P) => (
  <L className={className}>
    <path d="M6 6l12 12M18 6 6 18" />
  </L>
);
export const Pencil = ({ className }: P) => (
  <L className={className}>
    <path d="M5 19h3l9.5-9.5a1.8 1.8 0 0 0 0-2.5l-.5-.5a1.8 1.8 0 0 0-2.5 0L5 16z" />
  </L>
);
export const Clock = ({ className }: P) => (
  <L className={className}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l3 2" />
  </L>
);
// Bulleted list — the List card's thumbnail glyph. Filled dots echo the ⋯ menu
// glyph; the lines keep the 1.5-stroke line family weight. (Owner-picked over a
// stack-of-cards and a folder candidate.)
export const ListGlyph = ({ className }: P) => (
  <L className={className}>
    <circle cx="5.2" cy="6" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="5.2" cy="12" r="1.3" fill="currentColor" stroke="none" />
    <circle cx="5.2" cy="18" r="1.3" fill="currentColor" stroke="none" />
    <path d="M9.5 6h10M9.5 12h10M9.5 18h10" />
  </L>
);
// Add to / remove from a list — circled plus (spec) and its minus mirror.
export const PlusCircle = ({ className }: P) => (
  <L className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 8.2v7.6M8.2 12h7.6" />
  </L>
);
export const MinusCircle = ({ className }: P) => (
  <L className={className}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M8.2 12h7.6" />
  </L>
);

// --- passage-editor action dock --------------------------------------------
export const Copy = ({ className }: P) => (
  <L className={className}>
    <rect x="9" y="9" width="11" height="11" rx="1.5" />
    <path d="M5 15V5a1 1 0 0 1 1-1h9" />
  </L>
);
export const Cut = ({ className }: P) => (
  <L className={className}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <path d="M8 7.5 20 18M8 16.5 20 6" />
  </L>
);
export const Paste = ({ className }: P) => (
  <L className={className}>
    <path d="M9 4h6v3H9z" />
    <path d="M9 5.5H6a1 1 0 0 0-1 1V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6.5a1 1 0 0 0-1-1h-3" />
  </L>
);
export const Undo = ({ className }: P) => (
  <L className={className}>
    <path d="M9 7 4 12l5 5" />
    <path d="M4 12h9a6 6 0 0 1 0 12h-1" />
  </L>
);
export const Redo = ({ className }: P) => (
  <L className={className}>
    <path d="M15 7l5 5-5 5" />
    <path d="M20 12h-9a6 6 0 0 0 0 12h1" />
  </L>
);
// Jump to first / last marker (top / bottom of the passage).
export const ToTop = ({ className }: P) => (
  <L className={className}>
    <path d="M5 5h14" />
    <path d="M12 21V10" />
    <path d="M8 13l4-4 4 4" />
  </L>
);
export const ToBottom = ({ className }: P) => (
  <L className={className}>
    <path d="M5 19h14" />
    <path d="M12 3v11" />
    <path d="M8 11l4 4 4-4" />
  </L>
);
