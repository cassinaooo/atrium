---
name: snippet-paste-artifacts
description: "Root cause of the gwern-paste TTS artifacts (drop-cap letter split + CSS leak), the editor Save-bar fix, and the temporary paste diagnostics — groundwork for the Refine-with-LLM feature."
metadata: 
  node_type: memory
  type: project
  originSessionId: ca9a4587-dd6c-4283-b179-7073c33e81e8
---

Groundwork for the **"Refine with LLM"** TTS-prep feature (branch
`feature/snippet-refine-with-llm`). The grounding artifact is the user's
**"Guardian Angels"** snippet (gwern.net paste). Two TTS-breaking failure modes,
both **HTML→Markdown paste-pipeline** artifacts:

**FM1 — drop-cap first-letter split (FIXED, PR #88, ~156×/snippet).** gwern renders
a section's drop-cap initial letter as a **bare text node detached from its word by
a block boundary**, e.g. `…</svg></button></h1>W<p class="first-graf block">hat is
to be done?</p>` — the `W` sits BETWEEN `</h1>` and the `<p>`. `html-to-markdown.ts`
(turndown) faithfully serializes that split DOM → an orphan `"W"` block + a `"hat is
to be done?"` block; the self-linked-heading variant strips the first letter
(`## [aziness]` = Laziness, `[ooperative RL]` = Cooperative). TTS then reads single
letters with pauses and mangled section titles. **CSS-only `has-dropcap` paragraphs
convert FINE** (full word stays in the `<p>`) — only the detached-letter sections
break. Fix: `normalizeDetachedDropcaps()` in `html-to-markdown.ts` — a pre-turndown
regex that moves a lone letter sitting between `>` and a `<h1-6>`/`<p>`/`<li>` (past
any inline wrapper like a self-link `<a>`) into that block's first text run.
**Structural only — verified IDENTICAL letter count before/after, so prose is never
altered** (good test invariant: assert letter-count preserved). **Isomorphic** (regex,
no new deps — importing `@mixmark-io/domino` for a real DOM walk would bundle a 2nd
DOM into the CLIENT, same class of footgun as the jsdom rule, so DON'T).
**CEILING/SCOPE:** on the real paste it's 156→52 orphans and recovers every cleanly-
split heading, but the residual ~52 are NOT clean single-letter splits and are left
for the LLM refine step: (a) gwern paste **chrome** ("Tap to expand" collapse
buttons), and (b) sections where MORE than the initial letter was lost in the source
DOM (`<section>e<h4><a>ative Writing…` — "Cr" is simply GONE; only the link's
`title="…Creative Writing"` attr still has it — a possible future recovery path).
Don't chase 100% with ever-broader regex (hoisting through `<div>` only mangles
chrome). Collateral: some split fragments get mis-parsed as indented code blocks.

**ROOT CAUSE (both FMs, confirmed 2026-06-10): gwern.net's `copy` event
handler.** The page's JS registers a `copy` listener that `preventDefault()`s
and rebuilds the clipboard itself (`GW.copyProcessors`) — and that custom
serializer scrambles the text. Proof chain: served HTML clean → post-JS live
DOM clean (`<strong>Sovereignty</strong>` intact) → Chromium Select-all+Copy
clipboard scrambled (`gntyA GA mu`, `>C<h1`, `>W<p`) in BOTH text/html and
text/plain. **Platform-independent** (repro'd on desktop Linux Chromium =
user's Android Chrome capture). Upstream site bug — unfixable on our side at
the DOM level; the LLM scattered-word repair (refine prompt v2) is the right
countermeasure, FM1 regex helps the simple class at paste time. The FM2 CSS
leak most likely comes from the same processor serializing an injected
banner's <style> as text.

**FM2 — leaked CSS `<style>` block.** A raw CSS rule (`#banner { border: 6px solid
var(--GW-x-of-the-day-border-color); … }`) landed in `body_markdown` as a paragraph;
TTS would read CSS aloud. Seen in the ORIGINAL snippet (`b6cd9e14`) but **NOT
reproduced** in the re-paste (`c736b26e`) — that selection didn't include the banner
section, so the markup mechanism is still unconfirmed (needs a capture that includes
it).

**`raw_html` is the full-fidelity capture.** The original `b6cd9e14` had
`raw_html = NULL` (older/plain paste), so FM1/FM2 couldn't be traced. Pulling a fresh
paste through the editor persists the full untruncated HTML to `raw_html` (here
253 KB) — pull it from the user's Supabase project `<supabase-project-ref>` via the
Management API (`api.supabase.com/v1/projects/<ref>/database/query`, base64-encode
server-side, write to disk to keep it out of context). The CLI access token is in
`$SUPABASE_ACCESS_TOKEN`.

**Editor Save-bar fix (PR #87).** The editor's Save/Cancel sat at the BOTTOM of the
page, so the **fixed bottom `MiniPlayer` (z-40) covered them whenever audio was
playing** → Save unreachable. Moved to a **sticky top action bar** (Save top-right,
Cancel top-left) in `SnippetEditor.tsx`. **GOTCHA: any bottom-of-page CTA can be
occluded by the MiniPlayer** — anchor primary actions to the top or account for the
player's height. Existing UI tests select Save/Cancel by testid (position-agnostic),
so the move needed no test changes.

**Temporary diagnostics (PR #87, REMOVE later).** `SnippetEditor`'s `logAction()`
fires a Sentry **breadcrumb** + a server **beacon** (`POST /api/diag/log`, logs a
`diag.action` line, greppable via `vercel logs`) on editor_open / draft_loaded /
paste / mode_switch / save_*. The paste log carries the HTML **shape** (length +
head/tail) — full HTML is in `raw_html` on Save. Marked `⚠️ TEMPORARY`; delete once
FM1/FM2 are fixed.

**Refine-with-LLM decisions so far:** store the refined output in a **separate
`refined_markdown` column** (body_markdown stays canonical & untouched → prose
preserved, revert = NULL); read path centralizes on
`refined_markdown ?? body_markdown` so the TTS cache key auto-busts; **custom prompt
is per-snippet** (modal textarea, user-confirmed). The view/paragraph-highlight
display behavior when refined is **still an open decision**. Relates to
[[project-snippets]], [[audio-player]], [[vertex-ai-gemini]], [[client-instrumentation]].
