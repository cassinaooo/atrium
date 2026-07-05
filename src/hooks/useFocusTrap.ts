"use client";

import { useEffect, type RefObject } from "react";

// Elements that can receive keyboard focus inside a modal.
const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Standard modal focus management for a dialog/sheet container:
//  • on open, move focus INTO the container (unless something inside is already
//    focused — e.g. an `autoFocus` input — which we respect),
//  • keep Tab / Shift+Tab cycling within it (focus trap),
//  • on close (unmount / `enabled` → false), RESTORE focus to whatever had it
//    before the modal opened.
// `onEscape` is optional — pass it only where the component doesn't already run
// its own Escape handler, so Escape isn't handled twice.
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  opts: {
    onEscape?: () => void;
    enabled?: boolean;
    // Where to send focus on open. Defaults to the first focusable descendant;
    // pass a ref (e.g. the dialog container itself, made `tabIndex={-1}`) to land
    // focus on a named region so a screen reader reads its label first.
    initialFocus?: RefObject<HTMLElement | null>;
  } = {}
) {
  const { onEscape, enabled = true, initialFocus } = opts;
  useEffect(() => {
    if (!enabled) return;
    const container = ref.current;
    if (!container) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const focusables = () => Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));

    // Move focus in — but only if focus isn't already inside (respects a child
    // `autoFocus`). Prefer an explicit target, else the first focusable, else the
    // container itself.
    if (!container.contains(document.activeElement)) {
      const target = initialFocus?.current ?? focusables()[0];
      if (target) target.focus();
      else {
        container.setAttribute("tabindex", "-1");
        container.focus();
      }
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && onEscape) {
        onEscape();
        return;
      }
      if (e.key !== "Tab" || !container) return;
      const els = focusables();
      if (els.length === 0) {
        e.preventDefault();
        return;
      }
      const first = els[0];
      const last = els[els.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Return focus to the trigger so keyboard/SR users aren't dumped at the
      // top of the document when the modal closes.
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}
