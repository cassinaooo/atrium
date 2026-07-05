# Optical centering of the Atrium mark

The squared-A mark is **bottom-heavy**: the low bronze crossbar plus the wide,
tapering leg-base put its visual weight below the geometric center. Centering it
by its bounding box therefore makes it read as sitting too low — most visibly
inside masked app icons (the Fold 6 rounded square exacerbates it).

The fix centers the mark by its **visual mass** instead of its bounding box (a
standard "optical adjustment"; bottom-heavy / triangular forms are the canonical
case). The area-weighted centroid of the two paths is **y ≈ 54.8** in the 100-unit
box (ink "A" y ≈ 49.0, bronze crossbar y ≈ 66.9) — 4.79 below the true center — so
the mark is wrapped in `translate(0 -4.79)` in every source, landing its mass
center on the tile center.

A second change loosens the icon **breathing room**: prod filled the tile too
tightly (mark scale 0.90 for any/apple/favicon, 0.82 maskable), clipping the A's
legs against round/squircle masks. All tiles now use a uniform **0.72**.

## Figures

| | |
|---|---|
| `1-options.png` | The upward-nudge options considered: bbox (2.75), mass-center (4.79, chosen), optical-lift (6.79), across four icon masks with a true-center guide. |
| `2-breathing-room.png` | Mark-scale sweep at the chosen centering — prod's 0.90/0.82 vs roomier 0.72/0.64. |
| `3-before-after.png` | Before (main) vs after (this change), rendered from the **real generated icons** masked into circle / Fold-6 / Samsung / iOS shapes. |
