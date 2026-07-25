---
name: project-passage-typography
description: "PR #221: passage screen has text-wrap:pretty + TUNED hyphens:auto (hyphenate-limit-chars 7 4 3) on .prose.reader-prose only; raw auto rejected; Gemini hallucinated hyphen stubs — verify with DOM line reconstruction"
metadata:
  type: project
---

PR #221 (`feature/text-wrap-pretty`): the reading body `.prose.reader-prose`
(globals.css) has `text-wrap: pretty` + `hyphens: auto` **tuned** with
`hyphenate-limit-chars: 7 4 3` (Chromium) and the `-webkit-hyphenate-limit-before:4 /
-after:3 / -lines:2` longhands (Safari). Scoped to the reading view ONLY — the editor
preview keeps plain `.prose` (re-hyphenating under the caret is jarring), and the
NBSP-run `overflow-wrap: break-word` guard ([[project-reading-view-overflow]]) is
unchanged and composes with hyphenation.

- **Raw `hyphens: auto` was measured and REJECTED**: at 360px it produced 5+
  consecutive hyphenated lines and 2-char stubs ("in-", "com-"). The 7 4 3 floor
  (word ≥7 chars, ≥4 before hyphen, ≥3 after) eliminated every stub; at 884px the
  4-paragraph test passage hyphenates exactly once (`incomprehens-ible`). Don't
  loosen the limits without re-measuring at 360px.
- **en-only tradeoff, owner-approved**: hyphen points come from `<html lang="en">`.
  Non-English pasted passages get English break points; accepted because the app is
  English-centric. Revisit only with per-snippet language detection.
- Contract test: `tests/integration/ui/passage-text-wrap.spec.ts` — computed
  `text-wrap-style/hyphens/hyphenate-limit-chars` + surviving `overflow-wrap` on
  BOTH render branches (overlay + cold route) at 884/360, + editor stays `manual`.
  CI's Linux Playwright Chromium REALLY renders both features (hyphenation
  dictionaries are bundled; probed), so computed-style assertions are meaningful.
- **GOTCHA — Gemini hallucinates hyphen-level detail**: it twice reported stubs
  that did not exist ("tac-", "sim-") and once judged the fixed state DON'T-SHIP on
  that basis. Ground truth for line breaks = DOM reconstruction: walk each text
  node char-by-char with a `Range`, detect `rect.top` jumps, and report the
  word fragments around each break (same spirit as the scrollWidth ground truth in
  [[project-reading-view-overflow]]). Use Gemini only for gestalt judgments.

Related: [[project-display-font-size]] [[project-instant-passage-overlay]]
