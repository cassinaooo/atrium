---
name: project-ui-revamp-exploration
description: "The big UI redesign exploration — 4 brand-world prototypes (Lectern/Atrium/Carrel/Galley), decisions locked, listening-first warm study + brutalist opposite"
metadata: 
  node_type: memory
  type: project
  originSessionId: 651443d0-0b37-44f8-bcdd-193734b459a8
---

UI design exploration kicked off 2026-06-15. Goal: 4 distinct full prototype implementations, one PR each, each with a DISCOVERY report + IMPLEMENTATION report (linked at top) and inline screenshots. Optimize for speed/exploration now; integrate into real backend + green CI later at full feature parity. Tests/back-compat NOT a concern until consensus. Mocks must faithfully simulate real in-flight behavior (network latency, reactivity, streaming refine, TTS timing).

**Locked design decisions (user is not a designer; wants concepts explained):**
- **Soul:** warm, serious "gentleman's reading study" — old leather chair, sharp small side table, warm composite lighting, wood. CLEAN + SERIOUS, NOT cozy-cottage/plants-and-cats. → minimal border-radius (near-square), warm off-white "paper" (NOT pure white), restrained.
- **Listening-first** (TTS-with-highlight is the hero differentiator).
- **Single polished theme** per direction (no dark/sepia toggle), warm light.
- **Primary form factor CHANGED:** Fold 6 **closed/cover** screen ≈ **344 CSS px wide**, very tall (~22:9). Design at 344 first, verify iPhone ~390 + Fold-open 884. (Old primary was Fold open 884×1104.) One-handed thumb reach matters → bottom tab bar + player docked above it.
- **Merged library** in all 4: one saved list (links + text), type as facet/filter. Kills the Links/Snippets tab split.
- **Rename "snippets"** per direction; **new product name** per direction (each direction = its own brand world: name, wordmark, app icon, palette, type).
- Motion: restrained + a few signature hero moments (player expand, play→being-read, highlight glide).

**The 4 directions:**
1. **Lectern** — classic library. Fraunces+Spectral serif, cream `#F3ECDD`/ink `#211C15`/brass `#A6772E`/oxblood. snippets→Passages, list→Shelf.
2. **Atrium** — modern gallery. Geist/Inter + Source Serif 4, limestone `#ECE8E1`/clay `#B5563A`, hairlines+whitespace. snippets→Pieces, list→Collection.
3. **Carrel** — focused study desk/instrument. IBM Plex Serif+Mono, paper `#EFE9DD`/graphite/amber-lamp `#D29A3A` glow on active. snippets→Clippings, list→Desk.
4. **Galley** — THE OPPOSITE: stark brutalist mono. Black/white high-contrast, monospace (JetBrains/Space Mono) + grotesque body, exposed grid, 0 radius, hard borders, no warmth. snippets→Texts, list→Index.

**Also requested:** increase shared-link TTL to **30 days** (today there is NO TTL column on `shares`; needs `expires_at` migration + filter at integration time; surface "expires in 30 days" in share UI now).

Required screens per prototype: merged link/snippet list (with & without thumbnails), loading state, list actions (share/archive/delete), share interaction, archive interaction, delete interaction, snippet reading screen, refine-with-LLM, reading TTS w/ highlighting over diverse markdown (incl links — highlight must look good over .md palette), seeker/playing/pause states, edit screen, settings. Ideally full app (login, landing, archive, shared).

**CHOSEN BASE: Atrium.** Iterating on `proto/atrium-v2` (PR #107, branched off proto/atrium to preserve the 4 preview builds). Round 2 locked: **single accent `#8c631c`** (play outline, primary btn, seeker pointer, selected drawer icon, player play btn); **TTS highlight = `#bca479`** (midpoint accent↔paper), no underline; **NO TTL on Inbox** — the "30d" was a MISREAD of the prompt (user's real intent: longer GCS signed-URL lifetime when sharing a file with the agent, a separate infra task, NOT an app feature); all dividers unified to one rule; collection cards stack play+⋯ vertically; Inbox "Dismiss" + sender/duration at card bottom; bottom drawer ~20% shorter + consistent front-view icons (archive matches context-menu glyph, sliders for settings); top bar unified everywhere = opaque bar + gradient-below (no divider), safe-area-aware; player docked flush bottom:0 (was clipping on scroll); settings section labels right-aligned. Open thread: TTS highlight occasionally spans 2 sentences on long paragraphs (sentence-splitter estimation quirk in all prototypes). v2 changes locked: warm-paper bg (#ece5d6, Carrel's) + **graphite `#262219` chrome accent** (no orange/bronze on light UI) + **amber `#c0892a` RESERVED for reading-highlight + avatar complement only**; TTS highlight = amber wash, NO underline; list card-title 14px, thumbnails 48px, dividers more visible (--rule-soft #cfc5ad); nav = Collection/Inbox/Archive/Settings, snippet term = "Passage"; Carrel waveform seek bar (2px bars, 6px gaps, 13px tall); **player only on reading screen** (removed from global UIProvider → into ReadingView; docked low bottom:16px since no tab bar there; uniform 14px padding); passage header = `.masthead.read-head` (gradient kept, divider removed). Open judgment call flagged to user: kept amber for the *reading* highlight vs graphite — easy flip.

**Progress:** ALL 4 DIRECTIONS SHIPPED as PRs (awaiting user's pick / blend): **#103 Lectern** (`proto/lectern`, brass serif), **#104 Atrium** (`proto/atrium`, limestone/clay gallery), **#105 Carrel** (`proto/carrel`, amber-lamp instrument + waveform player), **#106 Galley** (`proto/galley`, brutalist mono opposite, B/W + red + yellow highlighter). Calibration after #103: user dropped the Articles/Passages type-filter (no top tabs — bottom-nav only) and confirmed shared patterns (per-card play-ring, player-cued-on-open, bottom 4-tab nav, links-open-in-reader). Brand strings now centralized in `src/app/_components/brand.ts` (atrium onward); each direction = brand.ts + globals.css + layout fonts only (components/harness identical). NEXT when user picks: integrate chosen direction into real backend + green CI at feature parity; do the 30d-TTL backend migration (`shares.expires_at` + filter) — currently only surfaced in mock share UI.

Shared mock harness in `src/proto/mock/` (store/player/markdown/refine/seed/content) is design-agnostic — reuse for the other 3. Reports: `docs/DISCOVERY.md` (shared, copy into each PR) + `docs/<dir>/IMPLEMENTATION.md` (cross-linked at top). Screenshots `docs/shots/<dir>/`. Capture script `scripts/shots.mjs <outDir> <baseURL>`.

**Screenshot pipeline (IMPORTANT — dev server too flaky for capture on this VM):** build + serve PROD, never screenshot against `next dev` (repeated-nav hydration races → menus/clicks silently no-op). Pipeline: strip Sentry/instrumentation/api so it builds clean (removed `src/instrumentation*.ts`, `src/app/api`, simplified error/global-error) → `npm run build` → `PORT=3000 npm run start` (harness background, NOT `&`) → `node scripts/shots.mjs`. Script gotchas baked in: wait for `html[data-hydrated='1']` marker (set by UIProvider useEffect) before interacting; fire overlay/menu clicks via `dispatchEvent("click")` (bubbles to React root — immune to hit-test/stacking jitger that breaks real `.click()` on lower menu items); `devIndicators:false` in next.config to hide the Next dev "N" badge from shots; reducedMotion context for stable scroll; deep-link `?play=1&seg=N` on reading route jumps the player to paragraph N for deterministic highlight shots; `?demo=loading` forces the skeleton.

Related: [[project_form_factor_fold6]] [[project-sharing]] [[project-snippet-refine-llm]] [[project-audio-player]] [[project-sentence-highlight]] [[feedback_token_efficient_images]]
