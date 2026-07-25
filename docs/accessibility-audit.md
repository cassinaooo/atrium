# Atrium — Accessibility Audit for Visually-Impaired & Blind Users

**Date:** 2026-07-05
**Scope:** Can a blind or low-vision person actually *use* Atrium today — get text in, start listening, and control playback — with a screen reader and/or without relying on eyesight? This audit feeds a marketing decision (can we credibly target visually-impaired users), so it errs toward candor over optimism.

**Method.** Three independent passes, cross-checked:
1. **Code inspection** of the full component tree (`src/components`, `src/app`, `src/app/globals.css`, `.design-sync/atrium.css`) — cited by `file:line`.
2. **Live automated scan** — axe-core 4.12 (WCAG 2.0/2.1 A & AA rulesets) against a **production build** running locally, at the primary form factor (Galaxy Z Fold 6 unfolded, 884×1104, touch).
3. **Live behavioural probes** — scripted focus tracking through the core flow (open a passage, observe where focus lands, inspect the reading-view dialog and the tap-to-seek target).

**Known limitation:** this audit did **not** include hands-on testing with real VoiceOver (iOS), TalkBack (Android), or NVDA hardware. Findings are from code + a headless engine + the WCAG spec; the *severity* of the announcement/focus gaps below would, if anything, feel worse on a real device, not better. A device pass with an actual screen-reader user is recommended before any accessibility marketing claim.

---

## Executive summary — is Atrium usable by blind users today?

**Partially. Not yet at a level we can market as "accessible."**

The good news is structural: the app is built on real semantic HTML. Buttons are `<button>`s with `aria-label`s, the tab bar is a labelled `<nav>`, landmarks (`<header>/<main>/<nav>`) and `<html lang="en">` are present, the audio **scrubber is a native `<input type="range">`**, and — crucially — the payoff action, **"Listen," is a properly-labelled button that works.** A blind user who reaches it will hear their text read aloud. That is the whole product, and its core is reachable.

The bad news is everything *around* that core is under-signposted for a non-visual user:

- **Opening a passage is silent and takes no focus.** The reading view is an in-app overlay opened via `history.pushState` (no navigation). Live probe confirms: after activating "Open passage," **focus stays on the background card** and the overlay `role="dialog"` is **unnamed** (`aria-label`/`aria-labelledby` both null). There is no live-region announcement. A screen-reader user activates the passage and, as far as their screen reader tells them, *nothing happened.* This is the single biggest barrier in the flow.
- **Nothing about playback is announced.** Press Play/Pause, a clip loads, the track advances, a seek renders — none of it is exposed through an `aria-live` region. The user relies entirely on hearing the audio itself; every *state* around it (loading, paused, error, "3 of 8") is visual-only.
- **Forms rely on placeholders as labels**, and **errors are never announced** (plain `<p>`s, no `role="alert"`/`aria-live`).
- **Low-vision users are blocked harder than blind users**: body/muted text and control borders fail WCAG AA contrast, there is **no visible keyboard-focus indicator**, and **pinch-zoom is disabled** (`maximum-scale=1`).

So: a determined, screen-reader-expert user could *fight through* the flow (the DOM content is all there, and `aria-modal` scopes the reader once found). A typical blind or low-vision user would likely stall at "I opened it and nothing was announced," or give up on the low contrast / no-zoom reading surface. The bones are unusually good; the dynamic-behaviour and visual-accessibility layers are not there yet.

**Verdict for the flow "text in → listen → control":**

| Stage | Blind / screen-reader | Low-vision |
|---|---|---|
| Sign in | ✅ Works (labelled, `role="alert"` errors) | ✅ |
| Save a link | ⚠️ Works but unlabelled field, silent errors | ⚠️ Contrast/zoom |
| Create/paste a passage (editor) | ❌ Unlabelled, transparent-text textarea with `▪`/`¶` glyphs read aloud | ⚠️ |
| Browse & pick a passage | ⚠️ Focusable card, good label, but *nested-interactive* confusion | ⚠️ Contrast/zoom |
| **Open the reading view** | ❌ **No announcement, focus not moved, dialog unnamed** | ✅ (visual) |
| **Start listening** | ✅ **"Listen" button works** | ✅ |
| Control playback (play/pause/seek/next) | ⚠️ Controls labelled & slider native, but **no state announced**, no `aria-valuetext` | ⚠️ Contrast |
| Tap a sentence to seek | ❌ Pointer-only (not keyboard/SR reachable) — but slider is an alternative | ✅ |

---

## What automated tooling alone would tell you (and why it's misleading)

The live axe-core scan of the production build reported only **3 violation types** on both Home and the reading view:

```
[serious]  color-contrast    (WCAG 1.4.3)  — muted text / tab labels 3.5–3.69:1
[serious]  nested-interactive(WCAG 4.1.2)  — focusable control inside a focusable control
[moderate] meta-viewport     (WCAG 1.4.4)  — maximum-scale disables zoom
```

A skim of that output could read as "mostly fine." **It is not.** Automated engines cannot detect the issues that actually break this app for a blind user — *no focus moved into the reader, no live-region announcements, an unnamed dialog, pointer-only seeking* — because each of those is "valid HTML that simply never speaks." The behavioural probe (focus tracking) and code inspection are where the real barriers surface. This is the central reason the audit did not stop at a scanner.

---

## Prioritized findings

Severity key: **Blocker** (stops a non-visual user completing the core flow) · **Serious** (major friction / AA failure) · **Moderate** · **Minor**.

### 1. Reading view opens with no announcement and does not take focus — **Blocker**
- **Evidence:** `src/components/ReaderOverlay.tsx:35` — `<div role="dialog" aria-modal="true">` with **no `aria-label`/`aria-labelledby`** and **no focus-management effect**. Opened by `ReaderProvider` via `history.pushState` (no route change). Live probe: after clicking "Open passage," `document.activeElement` is still the background card (`inOverlay: false`); overlay attrs `{role:"dialog", ariaModal:"true", ariaLabel:null, ariaLabelledby:null}`. The `<h1 class="read-title">` (`SnippetView.tsx:1362`) exists but is not referenced as the dialog name.
- **WCAG:** 2.4.3 Focus Order (A), 4.1.2 Name/Role/Value (A), 4.1.3 Status Messages (AA).
- **Recommendation:** On open, move focus to the dialog (or its `<h1>`); name the dialog via `aria-labelledby` pointing at the title; restore focus to the triggering card on close; add a polite live-region announcement (e.g. "Reading: {title}") since the pushState navigation is otherwise silent. Trap focus within the overlay while open.

### 2. No live regions for playback / loading / errors — **Blocker (for confident non-visual use)**
- **Evidence:** `MiniPlayer.tsx:338` marks the player `role="region" aria-label="Now playing"` but the status text ("reading aloud"/"paused"/"fetching"/"rendering", `MiniPlayer.tsx:372`), the time readout (`:439`), and track position ("3/8", `:365`) have **no `aria-live`**. Track changes (`onTrackChange` → reducer) are not announced. Errors are silent `<p>`s: `AddItemBar.tsx:59`, `ShareSheet.tsx`, `ProfileSettings.tsx`, `SnippetEditor.tsx:541`. Only two genuine live regions exist app-wide: `OfflineBanner.tsx:48` and the seek "just a moment…" pill (`SnippetView.tsx:1644`).
- **WCAG:** 4.1.3 Status Messages (AA).
- **Recommendation:** Add a single polite `aria-live` region for player state (play/pause/loading/track) and `role="alert"` on every error message. This is the highest-leverage fix for making the *listening* experience legible non-visually.

### 3. Text-entry forms use placeholders as labels; the passage editor is unusable non-visually — **Serious→Blocker (editor)**
- **Evidence:**
  - `AddItemBar.tsx:41-49` — URL input, `placeholder` only, no `<label>`/`aria-label`.
  - `SnippetView.tsx:1569` — refine-instructions `<textarea>`, placeholder only.
  - `SnippetEditor.tsx:543` (title) & `:604-634` (body) — the body `<textarea>` has **`color: transparent`**, **no accessible name**, and its `value` is the *decorated* text containing presentation glyphs `▪` (sentence) and `¶` (paragraph) (`editor-markers.ts`); the visible text is painted by an `aria-hidden` `<pre>` backdrop (`:596`). A screen reader reading/editing this field hears the marker glyphs interspersed with the words, on an unnamed field.
  - Mode toggle (`SnippetEditor.tsx:565`) uses color-only selected state — no `aria-pressed`/`role="tab"`.
- **WCAG:** 3.3.2 Labels or Instructions (A), 1.3.1 Info & Relationships (A), 4.1.2 (A).
- **Recommendation:** Add real `<label>`s (or `aria-label`) to every input; give the editor textarea an accessible name and either expose an unglyphed value to AT or move markers out of the editable value; mark the mode toggle with `aria-pressed`/tabs. (Note: link-save and share-target are the more common "text in" paths and are lighter to fix than the editor.)

### 4. Focusable cards nest focusable controls (nested-interactive) — **Serious → RESOLVED (PR #191)**
- **Evidence:** axe `nested-interactive` on `div[role]` with focusable descendants. `CollectionRow.tsx:132` — card body is `role="link" tabIndex={0}` and the same `<article>` also contains a focusable play `<a>` (`:175`) and the `CardActionsMenu` `<button>`. The whole card is one tab-stop that *contains* more tab-stops.
- **WCAG:** 4.1.2 (A). Also 2.4.3.
- **Recommendation:** Make the card title a real `<a>`/`<button>` rather than a `role="link"` wrapper around other interactives, or remove `tabIndex` from the wrapper and expose the inner controls directly.
- **RESOLVED — PR #191 (from a TalkBack UX walkthrough).** A **passage** card is now a **single** screen-reader stop. The card body keeps `role="link"` but carries one computed accessible name (`src/lib/card-a11y.ts` → "Passage: {title}. {N} minute listen." / "Article: {title}. {host}."); the decorative ¶/▢ glyph, dots, title and meta spans are `aria-hidden`; the "Listen" chip and — for a passage — the "More actions" menu are pointer-only (`aria-hidden` + `tabIndex=-1`), since a passage's actions live in the reading view its card opens. An **Article** (external URL) and **archived** rows keep the menu reachable to AT — they have no other action surface, so hiding it would strip Share/Archive/Delete from screen-reader users entirely. (Making links atomic too was tried and reverted for exactly that reason — a link needs an accessible actions surface first.) Verified by the "Collection accessibility" describe in `tests/integration/ui/collection.spec.ts` (live `ariaSnapshot`: one `link` node for a passage; link + reachable "More actions" for an article).
- **Also PR #191 — the top-bar account avatar / user menu was removed** app-wide (from both `AppHeader` and the reading-view `ReaderHeader`). The tester's verbatim ask: *"let's just drop this avatar… since the settings menu is accessible directly here [the bottom-nav Settings tab], I don't think it makes sense to have this interaction at all."* It was a redundant, semantically-empty extra focus stop. **Sign off** moved to the bottom of the Settings screen (last item). `ProfileProvider` (which only fed the avatar) was deleted with it.

### 5. Tap-a-sentence-to-seek is pointer-only — **Serious (mitigated)**
- **Evidence:** `SnippetView.tsx:118-139` — `ReadingParagraph` renders a plain `<div onClick>` with `cursor:pointer`, **no `role`, no `tabIndex`, no `onKeyDown`** (live probe: `{role:null, tabindex:null}`). So the "tap any sentence to jump there" feature cannot be reached by keyboard or activated by a screen reader. The paragraph *text* is still readable (real DOM text).
- **WCAG:** 2.1.1 Keyboard (A).
- **Mitigation:** The native seek slider (`MiniPlayer.tsx:414`) is a keyboard-accessible alternative for moving through the audio, so this is a feature gap rather than a hard blocker.
- **Recommendation:** Expose sentence seeking through focusable, labelled controls (or document the slider as the accessible path).

### 6. Color contrast below AA — **Serious (esp. low-vision)**
- **Evidence (measured live + from tokens `globals.css:12-40`):** muted text `--muted #8b8170` on paper `#fdfaf7` = **3.69:1** (`.card-meta` 11px, `.read-meta`, `.time`, `.mini-sub`, `.label`); tab labels **3.5:1** (`MainNav` 9.5px); brass button text `#f7f1e5` on `#a75e0c` ≈ **4.39:1** (14px, just under). Control **borders** `--rule #c8bda3` on paper = **1.79:1** (cards, inputs, menus, sheets).
- **WCAG:** 1.4.3 Contrast Text (AA, needs 4.5:1 / 3:1 large); 1.4.11 Non-text Contrast (AA, needs 3:1).
- **Recommendation:** Darken `--muted` toward ~`#6b6250` and `--rule` toward ~`#a89a7d`; bump brass button text to full `#fff` or darken the accent.

### 7. Pinch-zoom disabled — **Serious (low-vision)**
- **Evidence:** `src/app/layout.tsx:70` — `viewport.maximumScale = 1` (axe `meta-viewport`). Blocks the OS pinch-zoom low-vision users depend on.
- **WCAG:** 1.4.4 Resize Text (AA); relates to 1.4.10 Reflow.
- **Recommendation:** Remove `maximumScale` (and any `user-scalable=no`). Given the target audience, this is a near-mandatory fix.

### 8. No visible focus indicator — **Serious (keyboard & low-vision)**
- **Evidence:** `globals.css` — `.btn`/`.btn-brass`/`.btn-ghost`/`.icon-btn`/`.play-chip`/`.act-chip`/`.tab`/`.toggle` have `:active` styles but **no `:focus-visible`**; `SnippetEditor.tsx:633` uses `focus:outline-none`. Only `.field:focus` swaps its border.
- **WCAG:** 2.4.7 Focus Visible (AA).
- **Recommendation:** Add a global `:focus-visible` outline (respecting the warm palette) to all interactive classes.

### 9. Seek slider has no textual value — **Moderate**
- **Evidence:** `MiniPlayer.tsx:414` — native range with `aria-label="Seek"` but **no `aria-valuetext`**; value/max are raw seconds, so a screen reader announces "142" rather than "2:22 of 5:00". Time readout (`:439`) is visual-only.
- **WCAG:** 1.3.1 (A), 4.1.2 (A).
- **Recommendation:** Add `aria-valuetext={`${fmt(pos)} of ${fmt(duration)}`}`.

### 10. Modal focus traps / restore missing across dialogs & menus — **Moderate**
- **Evidence:** `ConfirmDialog.tsx:31` focuses Cancel and handles Escape (good) but does **not trap** Tab or restore focus on close. `ShareSheet.tsx`, `NotificationExplainer.tsx`, `CardActionsMenu.tsx` (`role="menu"`, `:90`) and (at the time) `UserMenu.tsx` open without moving focus in, trapping it, or restoring it; scrim backdrops are `<div onClick>` (dismiss not keyboard-reachable). _(UserMenu was later removed entirely — PR #191.)_
- **WCAG:** 2.4.3 (A), 2.1.2 No Keyboard Trap-adjacent.
- **Recommendation:** Standardize a focus-trap/restore hook across overlays and menus.

### 11. Icons have no `aria-hidden`; per-page `<h1>` missing on tab screens — **Minor**
- **Evidence:** `atrium-icons.tsx` SVGs carry no `aria-hidden`/`role` (harmless *today* because they only appear inside labelled buttons, but fragile). Tab pages (Home/Archive/Settings/Inbox) render no page-level `<h1>` (the masthead is a section label) — SR users lack a clear page title.
- **WCAG:** 1.3.1 (A), 2.4.6 Headings & Labels (AA).
- **Recommendation:** Add `aria-hidden="true"` to the icon primitive; add one `<h1>` per tab screen.

### 12. Reduced-motion & skip-link gaps — **Minor**
- **Evidence:** Several CSS animations lack a `prefers-reduced-motion` guard (`.menu pop`, `.sheet slideup`, `.dialog pop`, `.mini slideup`, `.skeleton pulse`, `.shimmer blink`); the JS follow-scroll (`useSpokenScroll.ts:143`) does honor it. No skip-to-content link.
- **WCAG:** 2.3.3 Animation from Interactions (AAA — not required for AA), 2.4.1 Bypass Blocks (A; low impact on a single-column mobile app).
- **Recommendation:** Add the media-query guards; skip-link is optional at this form factor.

---

## Bottom line — can we market Atrium to visually-impaired users now?

**No — not yet, and not honestly.** But it is closer than most apps and the gap is well-defined.

What's genuinely strong: the app already speaks the right primitives (semantic buttons, labelled nav, landmarks, `lang`, a **native accessible audio slider**, and a working, labelled **"Listen"**). The core value — *your saved text, read aloud* — is reachable, and the audio itself is the ideal output medium for a blind user. Very few reading apps start from this good a structural base.

What blocks a credible claim today:
1. **Opening a passage is silent and steals no focus** (Finding 1) — the flow's hinge moment gives a screen-reader user no feedback.
2. **No playback/loading/error is announced** (Finding 2) — the listening experience is legible only visually.
3. **Low-vision is under-served**: sub-AA contrast, no focus ring, and **zoom is switched off** (Findings 6–8).

These are not deep re-architectures. Realistically, **~1–2 focused engineering weeks** closes the marketable gap: add focus-move + naming + a live-region announcement to `ReaderOverlay`, one player `aria-live` region + `role="alert"` on errors, real `<label>`s, a contrast/token pass, remove `maximumScale`, and a global `:focus-visible`. Findings 1, 2, 6, 7, 8 are the must-haves; 3 (editor) and 5 (sentence-seek) can be a fast-follow since accessible alternatives exist (link-save, the slider).

**Recommended sequence:** (a) fix Findings 1, 2, 6, 7, 8; (b) do a hands-on VoiceOver + TalkBack pass with a screen-reader user; (c) *then* make an accessibility claim in marketing, scoped to what's verified on-device. Claiming it before the on-device pass would be a reputational risk with a community that tests these claims immediately and unforgivingly.
