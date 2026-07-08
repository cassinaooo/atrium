"use client";

import { useEffect, type RefObject } from "react";

// Elements that can receive keyboard focus inside a modal.
const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

// Stack of currently-open trap containers. Only the TOPMOST trap enforces, so
// a dialog stacked over another modal (Confirm over the reader overlay) never
// fights it for focus.
const trapStack: HTMLElement[] = [];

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
    // CSS selector for the on-open focus target, resolved inside the container at
    // mount (for targets deep in a child subtree, where no ref can reach). Wins
    // over `initialFocus`; falls back to it if nothing matches.
    initialFocusSelector?: string;
    // Blocking dialogs (scrim, nothing behind is interactive) also PULL focus
    // back when it lands outside — Tab-trapping alone doesn't stop programmatic
    // or assistive-tech focus from reaching controls under the scrim. Leave off
    // for surfaces that legitimately share the screen (the reader overlay lives
    // under the docked MiniPlayer).
    strict?: boolean;
  } = {}
) {
  const { onEscape, enabled = true, initialFocus, initialFocusSelector, strict } = opts;
  useEffect(() => {
    if (!enabled) return;
    const container = ref.current;
    if (!container) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    trapStack.push(container);
    const isTopTrap = () => trapStack[trapStack.length - 1] === container;

    const focusables = () => Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));

    // Move focus in — but only if focus isn't already inside (respects a child
    // `autoFocus`). Prefer the selector target, then an explicit ref, then the
    // first focusable, else the container itself.
    if (!container.contains(document.activeElement)) {
      const target =
        (initialFocusSelector
          ? container.querySelector<HTMLElement>(initialFocusSelector)
          : null) ??
        initialFocus?.current ??
        focusables()[0];
      if (target) target.focus();
      else {
        container.setAttribute("tabindex", "-1");
        container.focus();
      }
    }

    function onFocusIn(e: FocusEvent) {
      if (!strict || !isTopTrap() || !container) return;
      if (container.contains(e.target as Node)) return;
      const target = focusables()[0] ?? container;
      target.focus({ preventScroll: true });
    }

    function onKey(e: KeyboardEvent) {
      if (!isTopTrap()) return;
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
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      const i = trapStack.indexOf(container);
      if (i !== -1) trapStack.splice(i, 1);
      // Return focus to the trigger so keyboard/SR users aren't dumped at the
      // top of the document when the modal closes.
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
}
