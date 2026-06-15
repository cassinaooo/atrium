import React from "react";

type P = { className?: string };
const S = (props: React.SVGProps<SVGSVGElement>) => (
  <svg width={20} height={20} viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" {...props} />
);

// Filled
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
export const Shelf = ({ className }: P) => (
  <L className={className}>
    <path d="M4 5h6.5a1.5 1.5 0 0 1 1.5 1.5V19" />
    <path d="M20 5h-6.5A1.5 1.5 0 0 0 12 6.5V19" />
    <path d="M4 19h16" />
  </L>
);
export const Inbox = ({ className }: P) => (
  <L className={className}>
    <path d="M4 13l2.5-7h11L20 13" />
    <path d="M4 13v5h16v-5h-5a3 3 0 0 1-6 0H4z" />
  </L>
);
export const Box = ({ className }: P) => (
  <L className={className}>
    <path d="M3.5 7.5 12 4l8.5 3.5L12 11z" />
    <path d="M3.5 7.5v9L12 20l8.5-3.5v-9" />
    <path d="M12 11v9" />
  </L>
);
export const Gear = ({ className }: P) => (
  <L className={className}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v2.5M12 18.5V21M21 12h-2.5M5.5 12H3M18 6l-1.7 1.7M7.7 16.3 6 18M18 18l-1.7-1.7M7.7 7.7 6 6" />
  </L>
);
// front-view sliders (a control panel) — a grounded object, matching the others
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
export const Dots = ({ className }: P) => (
  <S className={className} fill="currentColor" stroke="none">
    <circle cx="5" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="19" cy="12" r="1.7" />
  </S>
);
export const Share = ({ className }: P) => (
  <L className={className}>
    <path d="M12 15V4" />
    <path d="M8 8l4-4 4 4" />
    <path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
  </L>
);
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
