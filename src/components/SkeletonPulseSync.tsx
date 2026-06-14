"use client";

import { useEffect } from "react";

// Keep the loading-skeleton pulse continuous across remounts.
//
// The instant-nav flow renders a skeleton TWICE in two different DOM trees: the
// route Suspense fallback (`loading.tsx` → `<ListSkeleton/>`) shows while the RSC
// payload streams, then React swaps it for the page, whose client list component
// renders its OWN `<ListSkeleton/>` during its `/api/items` fetch. That swap
// destroys the first skeleton's DOM and mounts a fresh one — and a CSS animation
// always restarts from 0% (full opacity) on a new element, so the pulse visibly
// "reset"/flashed mid-load (measured: a ~0.25–0.65 opacity jump at the handoff).
//
// Fix: pin every `skeleton-pulse` animation's `startTime` to the document
// timeline's origin. Progress is then `(timeline.currentTime mod duration)`,
// identical for every skeleton no matter when it mounted — so a freshly-mounted
// skeleton continues exactly in phase with the one it replaced. The
// MutationObserver re-anchors any skeleton added later (the second mount, route
// changes), and it runs in a microtask before paint, so there's no flash.
export default function SkeletonPulseSync() {
  useEffect(() => {
    const anchor = (el: Element) => {
      const withAnims = el as Element & {
        getAnimations?: () => Animation[];
      };
      if (typeof withAnims.getAnimations !== "function") return;
      for (const a of withAnims.getAnimations()) {
        if (
          "animationName" in a &&
          (a as CSSAnimation).animationName === "skeleton-pulse"
        ) {
          try {
            a.startTime = 0;
          } catch {
            // Timeline not ready yet; a later mutation will re-anchor it.
          }
        }
      }
    };

    const anchorTree = (root: Element) => {
      anchor(root);
      root.querySelectorAll(".skeleton").forEach(anchor);
    };

    anchorTree(document.body);

    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of m.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) anchorTree(node as Element);
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);

  return null;
}
