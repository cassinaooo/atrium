"use client";

import { useEffect, useRef, useState } from "react";
import { innerRadius, CARD_RADIUS } from "@/lib/nested-radius";

const GLYPH = "/app-glyph.svg";

// Square card thumbnail showing the source site's logo (favicon). Snippets have
// no site, so they pass no src and get the app glyph. If a favicon URL 404s or
// fails to load, we fall back to the same glyph — so the row layout is always a
// consistent square, never a broken image.
//
// FILLS the card row's vertical space as a true 1:1 square. `self-stretch`
// makes the box as TALL as the row (the card's content height); we then mirror
// that measured height onto the width via a ResizeObserver. (Pure CSS can't do
// this in a flex row: `aspect-square`/`h-full` need a *definite* parent height,
// and a stretched flex height isn't definite — width collapses instead.) The
// width never feeds back into the row height, so there's no layout loop.
//
// The corner radius is derived from the card's radius and the padding it sits
// inside (nested-radius math): with a 4px card and 12px padding the inner arc
// collapses to a square (0), keeping the thumbnail concentric with the card.
export default function CardThumbnail({
  src,
  padding = 12,
  className = "",
}: {
  src?: string | null;
  // Padding (px) between the card edge and this thumbnail — drives the radius.
  padding?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [side, setSide] = useState<number | undefined>(undefined);
  const ref = useRef<HTMLDivElement>(null);
  const showGlyph = !src || failed;
  const radius = innerRadius(CARD_RADIUS, padding);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setSide(el.offsetHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      data-testid="card-thumbnail"
      style={{ borderRadius: radius, width: side }}
      className={`relative min-h-[2.75rem] flex-shrink-0 self-stretch overflow-hidden bg-gray-50 ${className}`}
    >
      {showGlyph ? (
        // The glyph is a tile design — let it fill the square thumbnail.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={GLYPH} alt="" className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        // Plain <img> (not next/image): favicons are tiny, come from arbitrary
        // hosts, and we need onError to fall back to the glyph. Centered at ~60%
        // so a small favicon isn't blown up edge-to-edge.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          className="absolute inset-0 m-auto h-3/5 w-3/5 object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}
