---
name: snippet-refine-llm
description: "Refine-with-LLM feature — architecture (refined_markdown column, reading-markdown read path), the Gemini call gotchas (structured output, multi-part responses, thinkingBudget 0), and live-verified results on the Guardian Angels snippet."
metadata: 
  node_type: memory
  type: project
  originSessionId: ca9a4587-dd6c-4283-b179-7073c33e81e8
---

**"Refine with LLM"** (single PR #87 with the save-bar + FM1 fixes, branch
`fix/editor-save-access-and-paste-diagnostics`): TTS-prep refinement of a
snippet's markdown via **gemini-2.5-flash on Vertex**, sharing the TTS
credential path (extracted to `src/lib/vertex-auth.ts`).

**Architecture (decisions confirmed/made):**
- **Separate `refined_markdown` column** (+ `refined_at`, `refine_prompt_version`).
  `body_markdown` stays canonical and is NEVER touched; revert = NULL.
- **`reading-markdown.ts` is THE read-path rule**: display, paragraph segments
  and spoken text all derive from `refined_markdown ?? body_markdown` — so the
  view renders the refined version when present (keeps paragraph highlight 1:1
  with audio) and the TTS cache key auto-busts on refine / auto-restores on
  revert (content-addressed, no bookkeeping).
- **Refine = PREVIEW-only endpoint** (`POST /api/snippets/[id]/refine`); Accept
  persists via PATCH (stamps `refined_at` + version). PATCH **clears a stale
  refinement whenever body_markdown changes** (one extra read on save, not the
  hot TTS path). Always refines the CANONICAL body, never a prior refinement
  (no compounding drift). Shares copy the canonical body only.
- **Custom prompt = per-snippet** (modal textarea, user-confirmed), appended
  after the versioned default rules (`refine-prompt.ts`, `v1`,
  snapshot-pinned — bump the version when wording changes).

**Gemini call gotchas (all live-debugged on the 87 KB Guardian Angels doc):**
1. **Force structured output** (`responseMimeType: application/json` +
   `responseSchema`) so the model can't wrap the doc in chat prose — the
   mechanical prose-drift guard.
2. **Long responses arrive split across MULTIPLE `parts`** — concatenate all
   non-thought parts or JSON.parse fails mid-string ("Unterminated string").
3. **`thinkingConfig: { thinkingBudget: 0 }` is REQUIRED for long docs** —
   2.5-flash thinks by default and thoughts count against `maxOutputTokens`
   (65535); with thinking on, the 87 KB doc hit `finishReason: MAX_TOKENS`
   before emitting the document. Disabling also cut latency 4.5min → 73s.
4. Check `finishReason !== "STOP"` and fail loudly (route maps it to 502).
5. `maxDuration = 300` on the route (73s real for 87 KB; Hobby's 60s would
   truncate — same Pro-plan note as the TTS route).

**Live verification (Guardian Angels, real Gemini):** orphan single-letter
blocks 160 → **0** (the LLM healed even what the FM1 regex couldn't), all
headings prefixed semantically (`Title:`/`Section:`/`Subsection:` — the model
maps by document role, not raw depth; heading text verbatim), `#banner` CSS
leak removed, TOC → "Table of contents.", zero leftover `#` headings. Prose
preservation sampled at 97 fragments: 87 verbatim + 10 that were drop-cap
REPAIRS (healed sentence present) or removed nav chrome — effectively 100%.
Residual: a few `[Tap to expand] [backlinks…]` chrome lines survive (minor).

**UPDATE — moved to a Refine TAB on the snippet view, STREAMING (user
redirect).** The editor modal is gone; `SnippetView` has Read|Refine tabs and
`RefineTab.tsx` streams the refinement (route → `streamRefineMarkdown`,
`streamGenerateContent?alt=sse` → chunked text/plain; prompt version rides in
an `x-refine-prompt-version` header). Streaming can't use responseSchema, so
it uses the prompt's `"text"` format + **client-side `cleanupRefined()`**
(pure, lives in `refine-prompt.ts` so the client can import it; drops
intraword `**` — illegal in CommonMark, always scramble debris — and
whole-doc code fences). **Play-during-generation:** `/api/tts/preview`
(POST {text}→synthesize into the content-addressed cache→{v:hash}; GET ?v=
serves cache only, never synthesizes) — key derivation is IDENTICAL to the
snippet TTS route, so preview listening **pre-warms the exact cache entries**
the accepted paragraph queue will request. Auth + 8000-char cap + per-user
rate limit on the synthesis path.

**Prompt v2 (the garbling fix).** The user's garbled output ("tuali**zationA
GA sh**ould…") was IN THE SOURCE body_markdown: **the clipboard HTML itself
arrives scrambled from gwern's DOM** (fragments of a word scattered across
element/emphasis boundaries — `Soverei<strong>gntyA GA mu</strong>st`).
v1's "verbatim" constraint made the model PRESERVE the scramble; v2 adds a
SCATTERED-WORD REPAIR rule (with real damage examples; stray letter joins
the FOLLOWING fragment) and reframes the constraint to allow "transport
damage" repair. Also: links flattened to text (deliberate — URLs unreadable
aloud), backlinks/"Tap to expand"/"Similar Links"/metadata chrome removed
(with an explicit TOC exception so the "Table of contents." marker survives —
the model otherwise resolves rule conflicts inconsistently run-to-run).
Iterate by READING the output, not just stats: fragment-probe "misses" kept
turning out to be HEALED text (probe the healed form before concluding loss).

**Playwright gotchas:** intercept the refine endpoint with `page.route` (no
Gemini in CI — fulfill with full text; the client stream reader gets one
chunk). Don't `router.refresh()` right after accept/revert when an immediate
navigation follows — it races (ERR_ABORTED); fine when staying on the page.
Pre-warm `/snippets/[id]` with a goto before a flow that navigates to it —
the first-ever dev-server compile of that route HMR-reloads and aborts an
in-flight goto (known dev cold-compile flake).

Relates to [[snippet-paste-artifacts]], [[vertex-tts]], [[vertex-ai-gemini]],
[[project-snippets]], [[audio-player]].

**GOTCHA — out-of-band `apply_migration` (Supabase MCP) breaks the
Migration-dry-run check.** Applying a migration to the remote DB via MCP (done
here to unblock preview testing before merge) records a NEW version timestamp
(e.g. `20260610032836`) in `supabase_migrations.schema_migrations`. The PR's
`supabase db push --dry-run` then fails with "Remote migration versions not
found in local migrations directory." Fix: query the remote history and
RENAME the local migration file to that exact version — history aligns,
dry-run passes, and the on-merge push treats it as already applied.

**GOTCHA — Vercel gzip-buffers `text/*` streams.** The refine stream "worked"
locally but arrived ALL AT ONCE after ~1 min on the preview deploy: Vercel
compresses `text/plain` (any text/*) responses and the compressor buffers the
whole body. Fix: serve the stream as **`application/octet-stream`** (never on
the compressible-MIME list) + `Cache-Control: no-store, no-transform` +
`X-Accel-Buffering: no`. The TTS stream never hit this because `audio/mp4`
isn't compressible. Body stays UTF-8; clients using fetch+TextDecoder don't
care about the type.

**Model benchmark (2026-06-10, real 86 KB body, v2 text prompt):** the only
other text model served on this Vertex project/region is
`gemini-2.5-flash-lite` (no gemini-3 text family yet — only the TTS preview).
flash-lite: 37s total, **0.7s to first chunk**, but **DROPS whole prose
paragraphs** (4 confirmed missing, verified not healed-splits) + deletes the
TOC + leaves `[Similar Links]` remnants → disqualified, the hard constraint
is exactly what it breaks. `gemini-2.5-flash` (49s, battery PASS) stays.
Re-test when gemini-3-flash lands. Real speed lever available today =
chunked-parallel refinement (split → concurrent calls → rejoin), ~3-4x on
total time, at some cross-chunk-context risk.

**Player-highlight contract:** anything that wants the reading screen's
playing-paragraph highlight MUST put `groupId` + `segmentIndex` on its
QueueTracks and derive the active index from player state
(`state.tracks[state.currentIndex]`) — local "is playing" component state
dies as soon as playback starts. Used by SnippetView AND RefineTab
(`groupId = refine-preview:<snippetId>`).

**FINAL DESIGN (user-approved): refine is DISSOLVED INTO the reading view —
no tabs, no Accept/Discard.** ✨ button next to Edit → optional-instructions
panel → streams inline in the reading layout → **AUTO-APPLIES on completion**
(PATCH refined_markdown) → the standard paragraph queue/highlight/tap
interaction takes over by construction. Banner offers instant lossless
**Revert** + **Refine further** (iterates on the current refined text via
`base_text`). RefineTab.tsx deleted; SnippetView owns the flow. GOTCHA: the
applied-text handover effect must check `appliedTextRef.current != null` —
on an unrefined snippet `null === refined_markdown(null)` matches and hands
over mid-apply. Spec trick: delay only the FIRST PATCH (route counter) to
keep the streamed view up for tap-to-listen assertions.

**Prompt v3 — mid-sentence paragraph breaks.** gwern's copy processor also
splits blocks MID-SENTENCE (~100×/doc, even mid-word: "Once we f¶igure
out…"). v2 healed them only as a side effect (run-to-run variance — the user
caught survivors); v3 adds an explicit MERGE rule. Battery gained a
mid-sentence-break check (block ends unpunctuated + next starts lowercase);
live-verified 100 → 0. Editor Speech/HTML tabs removed (low value);
speech_text/raw_html stay in schema — saves OMIT the fields to preserve
existing overrides. FM2 closed with a deterministic paste-time guard in
html-to-markdown.ts (strip <style> pre-turndown + drop pure-CSS-rule output
blocks; verified surgical on the real body). Temporary diagnostics
(/api/diag/log + logAction) REMOVED — purpose served. Chunked-parallel
refinement deliberately NOT built (chunk boundaries would split the
scrambles the repair needs whole-doc context for).

**SAVE DURABILITY + Sentry blind spot (PR #93, branch `fix/refinement-save`).**
Report: a Brazilian iOS user got "Refinement failed partway — nothing was
saved" and NOTHING reached Sentry. Diagnosis:
- **READER-APP-6 (`PGRST204 refine_prompt_version not in schema cache`) is a RED
  HERRING.** Verified prod (`<supabase-project-ref>`): all 3 refined_* columns
  exist + migration `20260610032836` recorded. PGRST204 was transient PostgREST
  schema-cache staleness on a PREVIEW deploy right after the out-of-band MCP
  `apply_migration` (it self-heals; the column was never actually missing). That
  path returns 500 → client shows a DIFFERENT msg ("Couldn't save … original is
  untouched."). Lesson: match the EXACT user string to the code path before
  trusting a "closest" Sentry issue.
- **Real cause = a thrown (network) failure**, not an HTTP error. "failed
  partway — nothing was saved" only fires from `runRefine`'s catch when an
  exception throws AFTER streamed text arrived: the long (~70s) refine stream
  dropping mid-read on mobile, or the auto-apply PATCH failing at the network
  layer. (A non-2xx does NOT throw — `apiFetch` returns the response — so it
  hits a different branch.)
- **Why Sentry was blind (by construction):** a refine-stream failure happens
  AFTER the route's 200 is sent, so the route try/catch + Next `onRequestError`
  never see it; and `apiFetch` only sees the 200 (the break is while reading the
  streamed body). So neither end captured it. **Rule: any failure on a
  streaming route after the 200, or while a client reads a stream body, must be
  captured EXPLICITLY (`captureError` / server `Sentry.captureException`) —
  apiFetch + onRequestError do not cover it.**
- **Fix (user chose "Both"):** route now PERSISTS refined_markdown server-side
  in the stream's `onComplete` (refine auto-applies, so the server can accept —
  durable independent of the client; client PATCH stays as idempotent
  confirmation). Client `apply()` RETRIES the PATCH (3×, backoff, stop on 4xx)
  and `captureError`s the stream-read + final-PATCH failures. Server persist
  failure is swallowed (stream still closes) but `Sentry.captureException`'d.
  No DB migration (column exists). `onComplete` signature is now awaitable
  (`=> void | Promise<void>`) and awaited before `controller.close()`.

**LIVE PLAYBACK — refine streams into the STANDARD reader (branch
`feature/refine-llm-live-playback`).** Replaced the parallel
`refine-stream`/`refine-seg-N`/`playStreamSegment` preview renderer: streamed
refined paragraphs now append into the SAME reading view a saved passage uses
(sentence spans, highlight, per-clip scrubber + sentence-snap markers,
tap-to-seek, gapless queue) — ONE code path. Owner-chosen shape:
**all-or-nothing save** (promote `refined_markdown` once, on completion;
body untouched) — explicitly REJECTED progressive-persist (would partial-save on
a mid-stream drop) and a staging column (would branch the read/TTS paths).
- **Validated the feasibility worry ("interactions depending on final text
  length/total duration"): NONE do.** Every reader interaction is per-paragraph /
  per-CLIP (scrubber duration, highlight estimate, seek target, `activeSegment` =
  `currentTrack.segmentIndex`); the only completeness touchpoint is the gapless
  queue length (clip count), which a growing array handles. The real blocker was
  AUDIO SOURCE, not length: `/api/snippets/[id]/tts?seg=i` re-derives text from the
  SAVED snippet, which the unsaved stream doesn't have.
- **Why `?seg=i` is an INDEX, not a hash (answered a real design Q):** the audio
  CACHE is already content-addressed (`clipKey=sha256(spoken)` via
  `audioCacheKey`); the index exists only so a plain GET can re-derive text to
  **synth-on-miss** (iOS native + Range need a bodyless GET; you can't reverse a
  hash to text). So unsaved streamed text MUST carry its text in the request.
- **Mechanism:** `previewSegmentTrack(snippetId,title,seg,spoken)` builds a
  content-stable URL `/api/tts/preview?stream=1&v=<clipVersion(spoken)>` + the
  spoken text in `QueueTrack.body` (NEW optional field). The audio engine POSTs
  when `body` is set (`clipFetch`; the 3 gapless fetch sites — streamClip,
  warmAhead use it; native el.src can't POST so live-listen needs MSE, fine). The
  preview route's NEW `?stream=1` branch serves AUDIO (hit→buffered+X-Audio-Duration;
  miss MSE→`streamSpeechFmp4`, ~1s TTFA; native→buffered) and caches onComplete —
  mirrors the snippet route minus snippet-lookup + alignment. clipKey is IDENTICAL
  to the post-promote snippet route, so the handoff is a cache HIT, no re-synth.
- **SnippetView:** `segments`/`tracks` are now streaming-aware — while `refining`,
  derive from `planReading(completedRefinedMarkdown(cleanupRefined(streamText),
  phase==='streaming'))` (`src/lib/refine-reader.ts` excludes the in-progress tail;
  completed paragraphs are append-stable). `readerPropsFromMarkdown` extracted from
  `readerPropsFromSnippet`. The prop is aliased `segments: propSegments`; downstream
  is unchanged (one render path). Preview tracks carry `groupId===snippetId`, so the
  old `refine-preview:` group is GONE (`passageOwnsTrack` simplified to one equality).
- **Streaming is ESTIMATE-mode** (alignment keys off the saved snippet): gate
  `alignmentEnabled = isAlignmentEnabled() && !streamPlan`. GOTCHA: `buildSnapshot`'s
  audio-certainty gate must read the effective flag from a REF (`alignmentOnRef`) —
  the actor's TICK loop closes over a render-0 buildSnapshot, so a captured const
  would be stale and a streamed non-zero seek would wait on alignment that never
  comes. Real alignment lights up after promote + contentRefresh.
- TDD: unit `tests/unit/refine-reader.test.ts` (tail-exclusion + monotonic growth +
  byte-stable seg0 + previewSegmentTrack body/url); e2e rewrote `snippet-refine.spec`
  test 1 (streamed paras render as `snippet-rendered`/`seg-N` with `[data-sentence]`,
  no `refine-seg-*`; sentence tap warms preview + docks the standard player; ONE
  refined_markdown PATCH on completion). E2e must run on a PROD build (dev pg.ts 500s)
  and hold the streamed window open by DELAYING the promote PATCH (mirrors the old
  trick). Verified all reader specs (highlight/seek/breathe/paragraph/background) +
  overlay/continue/edit-back/tts still green.

**LIVE PLAYBACK — device-test bug fixes (same branch, round 2).** Four bugs found
testing on a long doc ("The Color out of Space"):
- **Main-thread FREEZE / "stops at 2nd paragraph" (refresh later shows full text).**
  `streamPlan` was keyed on the raw `streamText` ⇒ `planReading` + `cleanupRefined` +
  per-paragraph render ran on EVERY stream chunk (dozens/sec) over the whole growing
  doc = O(N²). FIX: compute the COMPLETED-paragraph prefix cheaply each render
  (`completedRefinedMarkdown` on RAW text — string ops, no marked) and key the
  expensive memo on THAT (changes once per paragraph, not per chunk). RULE: never key
  an expensive stream-derived memo on the raw accumulating buffer.
- **Highlight FLICKER as the stream grows.** Appending a paragraph rebuilt the whole
  `readingList`, recreating every paragraph's `dangerouslySetInnerHTML` and wiping the
  imperative sentence highlight. FIX: each paragraph is a `React.memo`'d
  `ReadingParagraph` (keyed on html + active); unchanged paragraphs never re-render.
  Also hardens the saved path vs the ~4Hz timeupdate re-render (supersedes the
  readingList-wide memo as the flicker guard).
- **Promote-during-playback HAYWIRE** (wrong paras, stuck "rendering", re-fetched the
  playing clip, lost timestamps). Root: the preview→saved tracks + alignment-ON swap
  MID-CLIP. KEY INSIGHT: the preview clips are BYTE-IDENTICAL to the saved clips (same
  content hash), and the engine's queue (`state.tracks`) only rebuilds when something
  dispatches playQueue/goTo — a SnippetView `tracks` MEMO change alone does NOT touch
  the engine. So nothing actually needs to rebuild at promote. FIX (owner asked for a
  SEAMLESS handoff "at the next sentence/paragraph change", NOT a hard-stop): on promote
  the view swaps to the saved segments (identical content ⇒ memoized paras don't even
  re-render) and audio keeps playing on the preview queue untouched; the ONLY deferral
  is turning real ALIGNMENT on — `alignmentHoldSeg` holds it OFF for the paragraph
  playing at promote (it finishes on the estimate, no mid-clip withhold) and an effect
  releases the hold at the next paragraph boundary (activeSegment change) ⇒ alignment on
  for everything after. `alignmentEnabled = isAlignmentEnabled() && !streamPlan &&
  !(alignmentHoldSeg!=null && activeSegment===alignmentHoldSeg)`. (Earlier round HARD-
  STOPPED at promote — SUPERSEDED.)
- **Leaving a passage left ORPHANED audio** (global MiniPlayer is scoped to the
  on-screen passage, so it hid while audio kept playing). Root: a bare `CLEAR` only
  empties reducer state; the gapless setQueue effect early-returns on `!tracks.length`,
  so the engine is never torn down. FIX: new `engine.stop()` (pause + `teardownSource`,
  instance stays reusable) behind a new `PlayerProvider.clear()` (engine.stop() +
  dispatch CLEAR). SnippetView hard-stops on UNMOUNT when the passage still owns the
  queue. RULE: stopping audio needs `engine.stop()`, not just a CLEAR dispatch.
- **`resetPlaybackForContentChange()`** (clear player + `clearLastSentence` +
  setLastMark(null)) is called on refine-start, revert, and promote-handoff — so a
  refinement round never resumes at a stale position (clearing the mark also stops the
  open-time resume staging from re-firing). See [[project-audio-player]]
  [[project-continue-playback]] [[sentence-highlight]].
- **GOTCHA (test infra):** a stale `npm run start` keeps re-grabbing its port (silent
  EADDRINUSE) → Playwright `BASE_URL` hits the OLD build and new specs fail for the
  wrong reason. Verify `grep -c EADDRINUSE` on the server log; switch to a fresh port.

**Prompt v5 — paragraph split/merge + punctuation + timestamp removal (PR #246,
branch `feature/refine-prompt-paragraphs`).** Two owner-verbatim transforms added
to `RULES` in `src/lib/refine-prompt.ts`:
- **Rule 9 PARAGRAPH FLOW & PUNCTUATION:** "Split, merge and change paragraphs
  punctuation as needed to facilitate reading." Reshapes GROUPING + punctuation only
  (paragraphs are the play/highlight unit); rule 6 still separately repairs
  transport-torn mid-sentence breaks.
- **Rule 10 TIMESTAMPS:** "Remove timestamps unless intentional as implied by the
  text itself." Leaked player/transcript/UI times drop; a time inside the author's
  sentence stays.
- **The reconciliation (owner call: "words safe, structure free"):** the old HARD
  CONSTRAINT ("You are NOT an editor… keep paragraph boundaries as close to the
  original as possible") DIRECTLY contradicted rule 9. Rewrote the constraint to be
  scoped to the author's WORDS (letters/wording/order preserved; nothing reworded)
  while explicitly permitting changes to how words are grouped + punctuated, and
  DELETED the contradictory "keep paragraph boundaries" clause. **Downstream is safe:**
  `readingMarkdown` derives segments/spoken-text from the FINAL refined_markdown, so
  restructured paragraphs just yield new segments + a fresh audio hash — no 1:1 map
  back to the original's paragraphs exists, nothing assumes structure is preserved.
- **CONVENTION (reaffirmed, the mechanical must-dos on ANY prompt wording change):**
  bump `REFINE_PROMPT_VERSION` (now `v5`; note v4 predates this memory's v1/v2/v3
  entries) AND refresh the pinned full-text snapshot
  (`npx vitest run tests/unit/refine-prompt.test.ts -u`). The snapshot IS the reviewed
  contract; `snippet-refine.test.ts` reads the version off the constant so it adapts
  automatically. No DB migration (attribution column already exists).
