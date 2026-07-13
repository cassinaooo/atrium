// On-device persistence for the reading-view font size — the Settings → DISPLAY
// control that scales the passage content (the `.prose` reading body). Kept
// deliberately local (localStorage, per-browser-profile / per-PWA-install): it's
// a personal reading-comfort preference, not account state, so there is no server
// sync. Mirrors src/lib/links-flag.ts.
//
// The size is applied as a CSS variable (`--reader-font-size`) on the document
// root; the reading prose consumes it (`.prose.reader-prose { font-size: var(...) }`),
// so a single write re-scales every reading surface (instant overlay + cold route)
// without prop-threading. Headings/quotes are authored in `em`, so they scale with it.

export type ReaderFontSize = "small" | "medium" | "large" | "xlarge";

// The base body px for each step. Everything else in `.prose` is `em`-relative, so
// these drive the whole passage. Medium is the default; Large (18) matches the look
// the reading view had before this control existed.
export const READER_FONT_SIZES: Record<ReaderFontSize, number> = {
  small: 14,
  medium: 16,
  large: 18,
  xlarge: 20,
};

// Ordered small→large for rendering the segmented control and for range checks.
export const READER_FONT_ORDER: ReaderFontSize[] = ["small", "medium", "large", "xlarge"];

export const DEFAULT_READER_FONT_SIZE: ReaderFontSize = "medium";

// Human labels for the control. Kept here so the component stays presentational.
export const READER_FONT_LABELS: Record<ReaderFontSize, string> = {
  small: "S",
  medium: "M",
  large: "L",
  xlarge: "XL",
};

const KEY = "reader.font-size";

// The CSS custom property the reading prose reads. Its fallback in globals.css
// equals the default step, so SSR / pre-hydration paints the default with no flash.
export const READER_FONT_CSS_VAR = "--reader-font-size";

// Fired on the window when the size changes so a mounted consumer (the applier,
// or the Settings control on another surface) can react live without a reload.
export const READER_FONT_CHANGED_EVENT = "reader-font:changed";

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

function isReaderFontSize(v: unknown): v is ReaderFontSize {
  return typeof v === "string" && v in READER_FONT_SIZES;
}

export function getReaderFontSize(): ReaderFontSize {
  const raw = store()?.getItem(KEY);
  // Absent / garbage / a removed step ⇒ fall back to the sensible default.
  return isReaderFontSize(raw) ? raw : DEFAULT_READER_FONT_SIZE;
}

export function setReaderFontSize(size: ReaderFontSize): void {
  // Guard the input so a bad call can't poison storage; unknown ⇒ default.
  const next = isReaderFontSize(size) ? size : DEFAULT_READER_FONT_SIZE;
  try {
    store()?.setItem(KEY, next);
  } catch {
    /* best-effort: a full/blocked store must not break the control */
  }
  applyReaderFontSize(next);
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(READER_FONT_CHANGED_EVENT, { detail: next }));
    }
  } catch {
    /* dispatch is a nicety, never a hard dependency */
  }
}

// Push the chosen size onto the document root as the `--reader-font-size` CSS var
// (in px). Called on boot (ReaderFontApplier) and on every change. Reads storage
// when no size is passed so a bare `applyReaderFontSize()` re-syncs from disk.
export function applyReaderFontSize(size: ReaderFontSize = getReaderFontSize()): void {
  try {
    const root = typeof document !== "undefined" ? document.documentElement : null;
    root?.style.setProperty(READER_FONT_CSS_VAR, `${READER_FONT_SIZES[size]}px`);
  } catch {
    /* no document (SSR) / blocked style access — the CSS fallback covers it */
  }
}
