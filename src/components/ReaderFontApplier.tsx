"use client";

import { useEffect } from "react";
import { applyReaderFontSize, READER_FONT_CHANGED_EVENT } from "@/lib/reader-font";

// Boot seam for the reading-view font size. Mounted once in the root layout, it
// pushes the on-device size onto the document root (`--reader-font-size`) as early
// as the client runs, and keeps it in sync when the Settings control changes it —
// on this tab (the change event) or another tab / PWA window (the storage event).
//
// The CSS var's fallback (globals.css) equals the default step, so SSR and the
// pre-hydration paint already show the default; this only re-scales when the stored
// preference differs (a brief post-mount reveal, like the Links flag).
export default function ReaderFontApplier() {
  useEffect(() => {
    const sync = () => applyReaderFontSize();
    sync();
    window.addEventListener(READER_FONT_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(READER_FONT_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return null;
}
