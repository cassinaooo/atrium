---
name: project-reading-view-overflow
description: "The .prose reading view must keep overflow-wrap so pasted-article content (NBSP-joined link runs, long URLs) never scrolls the page sideways"
metadata: 
  node_type: memory
  type: project
  originSessionId: e02fc268-f965-469d-baa2-1ab84b5b44e2
---

PR `feature/fix-passage-horizontal-scroll` (branch off main, 2026-06-24): fixed the
passage/snippet reading view scrolling horizontally.

**Root cause (validated against the real article in prod DB):** the reported "segment 37
overflows" passage (*The Adolescence of Technology*, 149 KB body, no refined version) had
**no tables, code blocks, images, or raw HTML**. The real culprit: pasted-article markdown
joins runs of short link-words with **non-breaking spaces (U+00A0)** — 437 of them — e.g.
`…exhibited [sycophancy](u),⍽[laziness](u),⍽[deception](u),…` (⍽ = U+00A0). Rendered, that
is `<a>sycophancy</a>,&nbsp;<a>laziness</a>,…`; the browser treats the whole NBSP-joined
enumeration as **one unbreakable word** and refuses to wrap it. `.prose` (globals.css) set
**no `overflow-wrap`**, so the line ran past the viewport → sideways scroll. General
mechanism (any long NBSP run / long URL / long word would do it), so the fix is content-
agnostic.

**Fix:** `.prose { overflow-wrap: break-word; }` in globals.css. `overflow-wrap` is an
**inherited** property, so it cascades to the link + `[data-sentence]` spans and forces a
break in any otherwise-unbreakable run. Also hardened `.prose table { display:block;
max-width:100%; overflow-x:auto }` defensively (`.prose pre` already had `overflow-x:auto`,
`.prose img` already `width:100%`). RULE: the reading prose renders arbitrary pasted
content — keep `overflow-wrap` on `.prose` or NBSP runs / long URLs reintroduce the bug.

**Regression test:** `tests/integration/ui/passage-no-horizontal-scroll.spec.ts` seeds a
snippet whose paragraph is an NBSP-joined link enumeration and asserts no horizontal
overflow (body scrollWidth ≤ clientWidth, zero elements past the viewport) at **884px
(Fold 6)** and **360px (narrow)**. (`no-horizontal-scroll.spec.ts` already covered the home
screen only.)

**Gotchas hit while verifying:**
- Snippet **content can't be rendered in `next dev`** — the pg.ts `toISOString` re-entrancy
  500s `/api/snippets` AND the cold `/snippets/[id]` route (see [[project-reading-ui-settle]]).
  Must verify on a **PROD build** (`npm run start`). Both work there.
- `pkill -f "next-server"` (and `pkill -f` broad patterns) **kills my own shell → exit 144**
  on this VM. Kill the server by port instead: `kill $(lsof -ti :3000)`.
- Foreground `sleep` is blocked (exit 144/143). Poll readiness with `curl --retry`.
- **Gemini screenshot interpretation false-positived** on the fixed state: the repro
  fixture's self-referential text ("reproduces the horizontal-scroll bug") + hyphenated
  words wrapping at their hyphen near the margin read as "cut off." A sharper either/or
  prompt ("glyphs SLICED vs wraps cleanly onto the next line") corrected it to (B) clean.
  The DOM measurement (body scrollWidth == clientWidth) is the ground truth.

Related: [[project-instant-passage-overlay]] [[project-sentence-highlight]] [[feedback-local-devserver-flaky]]
