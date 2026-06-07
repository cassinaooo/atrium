// Nested border-radius math for concentric UI.
//
// Anchor a fixed radius at the OUTER element (the card). Any element nested
// inside it, inset by padding P between the two edges, must use a smaller
// radius so the two arcs share a center and the gap looks uniform around the
// curve:
//
//   R_inner = R_outer - P
//   R_outer = R_inner + P
//
// When the padding is larger than the outer radius the formula goes negative;
// a radius can't be negative, so it clamps to 0 (a square inner corner — still
// concentric, the arc has simply collapsed to a point).
//
// All values are CSS pixels.

// The project-wide anchor: every card's outer corner.
export const CARD_RADIUS = 4;

// Radius for an element nested `padding` px inside a `outer`-radius parent.
export function innerRadius(outer: number, padding: number): number {
  if (!Number.isFinite(outer) || !Number.isFinite(padding)) {
    throw new Error("innerRadius: outer and padding must be finite numbers");
  }
  return Math.max(0, outer - padding);
}

// Radius an outer element needs so that an element nested `padding` px inside it
// renders at `inner` radius. (Inverse of innerRadius; no clamp — growing outward
// is always well-defined.)
export function outerRadius(inner: number, padding: number): number {
  if (!Number.isFinite(inner) || !Number.isFinite(padding)) {
    throw new Error("outerRadius: inner and padding must be finite numbers");
  }
  return inner + padding;
}
