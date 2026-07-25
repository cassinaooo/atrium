---
name: project-snippets
description: "Snippets feature — architecture, XSS posture, and the editor syntax-highlight technique (and why react-simple-code-editor was rejected)."
metadata: 
  node_type: memory
  type: project
  originSessionId: c2934242-b014-4226-a7ae-8eca750bc8e2
---

Text **snippets** shipped (PRs #35, #37, #38): paste/type or share text, kept as
listenable clippings separate from the reading list. Tab label is **"Links"** (not
"Reading List"). Cards open on a **tap anywhere** and show a date lower-right (added
date in active tabs, archived date in Archive). Archive is **one combined stack** of
links + snippets, most-recently-archived first (`updated_at desc`), interleaved.

**Architecture (decisions confirmed with the user up front):**
- **Separate `snippets` table** (+ `snippet_drafts`), not an extension of `items`.
- **Full URL routing** for the three tabs: `/` (Reading List), `/snippets`
  (list + `/new`, `/:id` viewer, `/:id/edit`), `/archive` (items + snippets union).
  `MainNav` replaced the old in-page `ItemsContext.view` toggle but kept the
  `tab-active`/`tab-archive` testids; added `tab-snippets`.
- **Share-target dispatch** lives in pure `classify-share.ts`: a bare URL → reading
  list (existing extract flow); text (or text+URL) → a single-use `snippet_drafts`
  row, redirect to `/snippets/new?draft=<id>`.

**XSS posture (the footgun to respect):** `body_markdown` is canonical and the ONLY
thing ever rendered, always sanitized. `raw_html` is an immutable archive of the
pasted HTML, shown only as escaped text, never injected. Server render =
`render-markdown.ts` (marked + **sanitize-html**); client preview =
`render-markdown-client.ts` (marked + browser DOMPurify); both share the allow-list
in `markdown-sanitize.ts`.

**jsdom crashes on Vercel — codebase-wide, fixed + guarded (PR #37).** jsdom throws
`ERR_REQUIRE_ESM` at import time on Vercel's Node runtime, so ANY deployed route that
imports it 500s — fine in local dev, instant crash deployed. The snippet view
(render-markdown) and share route (extract.ts) both hit this. Fix: server HTML
sanitization uses **sanitize-html** (pure JS), link metadata uses `fetch-meta.ts`
(regex). `extract.ts` was deleted; `src/` is now jsdom-free, enforced by
`tests/unit/no-jsdom-in-src.test.ts` (fails the build if any `src/` file imports
jsdom). Never use DOMPurify server-side (needs a jsdom window).

**Share target = plain text only (platform limit, left as-is).** Web Share Target
delivers `title`/`text`/`url` as plain strings — no HTML flavour — so a shared
snippet CANNOT retain rich formatting. Paste keeps formatting because the clipboard
carries `text/html`; a share intent doesn't. Don't try to "fix" this.

**Share redirects must be 303, not the default 307.** The share target is a POST;
`NextResponse.redirect` defaults to **307** (preserves method) → re-POSTs to GET-only
pages (`/`, `/login`, `/snippets/new`) → 405 → installed-PWA "crash". Use **303 See
Other** so the intent follows with a GET.

**Bronze break markers ALSO in the reading view (PR #165).** The same ▪/¶ bronze cue
is rendered in `SnippetView` reading: `wrapSentencesHtml` gained a `{markers:true}` opt-in
(`insertBreakMarkers`) that, after the sentence partition is applied, inserts ▪ where the
`data-sentence` INDEX CHANGES between adjacent spans (NOT before every interior span — one
sentence yields multiple same-index spans when inline markup like `**bold**` splits it across
text nodes, and those formatting boundaries must get no square; fixed PR #210, was putting ▪
mid-sentence) (grouped per block via `blockOf`, so a new paragraph's first sentence
gets no leading ▪) and ¶ after each block's last span. `.reader-mark` is `opacity: 0.5` (PR #210). `.reader-mark` is aria-hidden, sits
BETWEEN `[data-sentence]` spans (so the spoken-highlight/dim never touches it), `user-select:none`
(out of copied text), and carries NO data-sentence (tap-to-seek/highlight ignore it). Glyphs
reuse `editor-markers` constants. NEVER in `body_markdown`/spoken text — render-time only;
spacing is CSS margin (not inserted spaces), so nothing to strip here (unlike the editor).

**Editor = ONE plain `<textarea>` + a bottom action dock. The Prism overlay is GONE
(PR #164).** The old transparent-textarea-over-Prism-`<pre>` overlay caused both
reported bugs: (1) the *visible* text WAS the overlay, so every keystroke re-ran
`Prism.highlight()` over the whole doc synchronously in render (unmemoized) +
a `scrollHeight` reflow — slow on the Fold 6; (2) `break-words` gave the plain
textarea text node and the Prism-`<span>`-segmented `<pre>` different mid-word break
points, so the caret/selection drifted a line off the coloured glyphs. Collapsing to
a single visible textarea kills both: what you select is exactly what you see, no
per-keystroke Prism. `prismjs` dep removed; `.snippet-md-highlight` token CSS gone.
Tabs are now just **Markdown / Preview** (Speech + HTML tabs were already removed).
**UPDATE (same PR, later round): a MARKER-ONLY backdrop overlay came back** for
bronze presentation markers — ▪ at sentence starts, ¶ at paragraph ends (`editor-markers.ts`:
`decorate`/`stripMarkers`/`toCanonicalOffset`/`renderMarkerHtml`; `.editor-mark` =
`var(--accent)`). Structure: transparent `<textarea>` (caret bronze via `caret-color`,
text transparent) over a `<pre data-testid=editor-backdrop>` that paints the SAME
decorated text with markers in bronze spans. This is NOT the Prism bug redux: only the
single break-safe marker glyphs are spanned and both layers hold identical decorated
text + wrapping CSS, so they can't drift (the Prism bug came from spanning long WORDS
under break-words). **Canonical vs decorated split is the key model:** `body`
(history/save/every action) is marker-FREE; the textarea shows `decorate(body).text`
(markers inserted) + a `map[]` canonical→decorated offset table. `currentSel`/`setSelection`/
paste/the queued-caret layout-effect all map through `map`/`toCanonicalOffset`; markers
are stripped before save (asserted vs DB in e2e) and never reach copy/cut/delete/nav. IME
guarded with composition start/end (don't re-decorate mid-composition). Native textarea
carets CAN'T be thickened via CSS (only `caret-color`) — "double thickness" would need a
custom-drawn caret overlay (declined). Playwright value assertions must strip ▪/¶ (the
DOM value is decorated) — see the `bodyValue`/`setCaret`(canonical)/`selection` helpers.
**Marker spacing + deletion semantics:** ▪ carries a trailing **NBSP presentation space**
(`PRESENTATION_SPACE`, stripped by `STRIP_RE=/▪ ?|¶/`) so it's never glued to the next
sentence (the space BEFORE ▪ is the canonical inter-sentence space — never doubled).
Deleting a marker must edit REAL content, not the re-appearing glyph (deleting the glyph
left canonical unchanged → controlled value reset → **caret jumped to end** — the bug):
`onKeyDown` detects a decoration char in the delete direction and redirects —
backspace-on-▪ deletes the PRECEDING canonical char, backspace-on-¶ deletes the FOLLOWING
whitespace run (collapses the paragraph break). The queued-caret layout-effect keys on
`[hist, decorated]` (a presentation-only edit leaves `decorated` identical, so `hist`
forces the re-apply). Test `setCaret` must land AFTER inserted markers (skip trailing
decoration) to actually exercise the marker-delete path. **Caret-in-view** (`keepCaretVisible`):
the visible band's bottom = `visualViewport.bottom − dockHeight` (the keyboard shrinks the
viewport AND the fixed dock floats above it — count BOTH); when the caret leaves the band,
re-anchor it to **25% down the viewport** (`CARET_ANCHOR=0.25`), NOT just barely inside (that
left it behind the dock). Scrolls the `<body>` (the real scroller). **TRIGGER: ONLY the dock
nav buttons** (`revealCaret()` after navMarker/navEdge) — NOT `selectionchange` / vv-scroll
(those re-anchored while the user manually scrolled/typed, fighting them; both listeners were
REMOVED). e2e: park caret MID-document (assert setting the selection does NOT scroll), then a
"next sentence" dock jump anchors it to ~0.25 (polled — the rAF scroll runs after the click).
(`react-simple-code-editor` stays rejected — spreads `rest`/testids onto its wrapper
`<div>`, no textarea ref, breaks the paste→markdown `selectionStart` handler.)
Structure-editing now lives in a **bottom dock** (`EditorDock.tsx`, shown while the
body is engaged, rides above the keyboard via `visualViewport`): edit row
(copy/cut/delete/paste/undo/redo — copy/cut/delete act on the caret's sentence when
nothing selected) + nav row (prev/next sentence ‹›, prev/next paragraph «», first/last
marker — MOVE caret with no selection, EXTEND with one). Dock buttons are
borderless/bronze (`--accent`), match the passage-page `.icon-btn` actions, 20px,
disabled opacity 0.5. Buttons `preventDefault` on press to keep focus/selection in the
textarea; actions read the textarea's LIVE `selectionStart/End` — React `onSelect`
does NOT fire from a programmatic `setSelectionRange`, so don't track selection in a
ref off it (use `selectionchange` on `document` instead — that one DOES fire for
programmatic selection). Pure, unit-tested modules: `editor-selection.ts`
(sentence/paragraph boundaries reuse `sentence-split`'s `sentenceRanges`; move/extend
math) + `editor-history.ts` (content undo/redo, time-coalesced typing bursts, discrete
op steps; selection-undo out of scope). **Caret-in-view** (`keepCaretVisible`): a
textarea exposes no caret geometry → measure via a mirror `<div>` (clone styles+text,
read a span's `offsetTop`; use `offsetTop` NOT `getBoundingClientRect`+window-scroll —
offsetTop is immune to which element scrolls). **GOTCHA: the editor page scrolls
`<body>`, NOT the window** (html+body both `h-full overflow-y:auto`), so
`window.scrollBy`/`window.scrollY` are inert — walk to the real scroll ancestor
(overflowY auto/scroll + scrollHeight>clientHeight) and set its `scrollTop`. Dock
rides above the keyboard via `visualViewport` (device-only). e2e must run on a PROD
build (snippet routes 500 under `next dev`, pg.ts toISOString).

**Spoken-text (`speech_text`) override model — `null` means auto-derive.** The Speech
panel's `displaySpeech = speechDirty ? speechText : markdownToSpeakableText(body)`. Save
persists `speechDirty ? text : null` — so **`null` = keep deriving from the body on every
edit**, a non-null value = a frozen override the user hand-tuned. **"Regenerate from
Markdown" must clear the override** (`setSpeechDirty(false)`), NOT set it true — setting it
true froze the derived text as an override so it stopped tracking later body edits (real bug,
fixed PR `fix/snippet-regenerate-speech`, caught by the test-suite audit's coverage-gap
finding: regenerate-then-save was never asserted).

**Tap-to-open over a swipe surface — use `onClick` + a "did-drag" ref, NOT
use-gesture's `tap`.** Cards open on tap anywhere, but the swipe `useDrag` owns the
pointer surface. use-gesture's `tap` flag does NOT fire on Playwright `.click()`
(synthetic clicks don't produce the pointer sequence it wants), so the test failed.
Solution in ItemCard/SnippetCard: a real `onClick` handler guarded by a `movedRef`
(set true once a gesture moves >4px, reset on `first`) so a swipe never also opens.
Keyboard a11y via `role="link"` + Enter/Space.

Conversion: `html-to-markdown.ts` uses turndown (bundles domino → no jsdom, safe
client+server). Other shared-DB test gotchas hit this session: PostgREST bulk insert
needs **homogeneous keys** across rows (mismatched keys → PGRST102), and first-hit
dev route compiles are slow/racy (bump first-assertion timeouts to ~20s; can drop a
POST body). Relates to [[feedback-shared-supabase]] (tests reseed snippets),
[[project-swipe-actions]] (archival_status reused), [[form-factor-fold6]].
