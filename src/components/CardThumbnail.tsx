"use client";

import { useState } from "react";
import { innerRadius, CARD_RADIUS } from "@/lib/nested-radius";

const GLYPH = "/app-glyph.svg";

// Square card thumbnail showing the source site's logo (favicon). Snippets have
// no site, so they pass no src and get the app glyph. If a favicon URL 404s or
// fails to load, we fall back to the same glyph — so the row layout is always a
// consistent square, never a broken image.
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
  const showGlyph = !src || failed;
  const radius = innerRadius(CARD_RADIUS, padding);

  return (
    <div
      data-testid="card-thumbnail"
      style={{ borderRadius: radius }}
      className={`flex h-10 w-10 flex-shrink-0 items-center justify-center overflow-hidden bg-gray-50 ${className}`}
    >
      {showGlyph ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={GLYPH} alt="" className="h-6 w-6" />
      ) : (
        // Plain <img> (not next/image): favicons are tiny, come from arbitrary
        // hosts, and we need onError to fall back to the glyph.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          className="h-6 w-6 object-contain"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}
