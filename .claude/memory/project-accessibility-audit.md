---
name: project-accessibility-audit
description: Accessibility/a11y state for blind & low-vision users — findings, verdict, where the doc lives
metadata:
  node_type: memory
  type: project
---

PR #179 (`feature/accessibility-audit`, docs-only): `docs/accessibility-audit.md` audits whether blind/low-vision users can do the core flow (text in → listen → control). Method = code inspection + live axe-core on a PROD build at Fold 6 + scripted focus probes (no real VoiceOver/TalkBack device pass — recommended next).

**Verdict: partially usable, NOT yet marketable as accessible.** Strong bones (semantic buttons w/ aria-label, labelled `<nav>`, landmarks, `<html lang>`, native `<input type=range>` scrubber, working labelled "Listen"). Blockers a screen reader can't work around: **(1)** `ReaderOverlay` (`role=dialog aria-modal`) opens via `history.pushState`, is UNNAMED, and does NOT move focus in — verified live (activeElement stays on the background card); **(2)** NO `aria-live` for playback/loading/error state (player silent to SR); plus placeholder-as-label forms + editor textarea (`color:transparent`, reads `▪`/`¶` glyphs), sub-AA contrast (muted 3.5–3.69:1, borders 1.79:1), no `:focus-visible` ring, `maximum-scale=1` blocks zoom, pointer-only tap-a-sentence seek (`ReadingParagraph` = bare `<div onClick>`). Automated axe alone found only 3 issue types — it CANNOT see the no-focus-move/no-live-region/unnamed-dialog barriers, so don't trust a clean scanner run here.

**Owner takeaway:** ~1–2 eng weeks (findings 1,2,6,7,8 must-haves) + on-device SR pass BEFORE any accessibility marketing claim.

**FIXES landed — PR #181 (`feature/accessibility-fixes`):** implemented ALL findings EXCEPT #6 contrast (owner design call). Shared `src/hooks/useFocusTrap.ts` (focus-in/Tab-trap/restore, optional onEscape + initialFocus) is the reusable modal-focus primitive — applied to ConfirmDialog/ShareSheet/InstallPrompt/NotificationExplainer/ReaderOverlay; menus (CardActionsMenu/UserMenu) got focus-first + Escape-restore + arrow nav. Key gotcha resolved: axe `nested-interactive` on cards came from dnd-kit `SortableRow` spreading `{...attributes}` (adds role=button/tabindex for a KeyboardSensor NOT configured) around the card's own controls — DROP `{...attributes}`, keep `{...listeners}`; pointer/touch reorder unaffected (verified drag/touch-reorder specs). Reading paragraphs made role=button+tabIndex+Enter/Space (text stays the a11y name). `.sr-only`/`.skip-link`/`:focus-visible` added to globals.css. Verified via live axe on prod build (home/reading 3→1 violations, only contrast left) + focus probe (focus now enters named overlay). See [[project-first-run-setup]] for the local favicon/webpack-build workarounds used to run axe.
