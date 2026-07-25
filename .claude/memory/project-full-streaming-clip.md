---
name: project-full-streaming-clip
description: IN-PROGRESS feature branch — unified clip pipeline + reactive progressive-trust markers (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 44414ecc-ca39-49c3-9b44-ed559cab0e49
---

Branch `feature/full-streaming-clip` off main, **stacked PR #140** (one PR, sequential
commits — owner chose this over per-phase PRs). Formalizes the approved plan: requesting a
clip resolves audio AND timestamps progressively, every UI surface derives from the
best-available marker and re-derives as trust climbs; folds in #130 + revisits #129. Builds
on [[project-streaming-align-unify]] (#127 server already streams) / [[project-reading-ui-settle]]
(#128 settle) / [[project-sentence-refine-breathe]] (#122 breathe+gate).

**Stable preview alias (looked up — Vercel truncates+hashes the long branch slug):**
`reader-app-git-feature-full-s-7d6fae-willianscfa-3853s-projects.vercel.app` (Brave Shields DOWN).

**LANDED + green (committed/pushed):**
- **PR1a `renderClip`** (`src/lib/render-clip.ts`): ONE identity per clip
  `{spoken,offsets,wordCounts,weights,clipKey,alignKey}`; `/tts`+`/align` per-seg paths route
  through it. `clipKey == audioCacheKey(spoken,voice,model)`, `alignKey == alignObjectKey(clipKey,
  offsetsTag(offsets))`. No cache bust, no client change.
- **PR1b 16kHz PCM aligner artifact** (services/aligner): `config.pcm_object_key` =
  `{clipKey}.pcm16.v1.raw` (partition-AGNOSTIC, keyed on audio hash only). `storage.get/put_pcm16`,
  `audio.pcm16_to_wav/resample_pcm16`, `service._load_16k_wav` (PCM hit → skip m4a decode AND
  survive a poison/"moov" m4a; miss → decode once + populate). Used by `_align_incremental` +
  `_align_offline`; `app.py /align/stream` best-effort stores 16k from the teed 24k after
  streaming. ADDITIVE, no ALIGNER_VERSION bump. PCM is ALIGNER-ONLY, never to client. New
  torch-free `test_pcm_storage` joins the aligner CI set (+httpx); read-through in test_service
  (local torch gate).
- **PR2 MarkerStore + libs (write-only, nothing reads it yet):** `marker-trust.ts`
  `deriveSegMarkers` maps estimate+partial+canonical → per-sentence start/end trust
  (estimate<derived<startCertain<bothCertain). **It is a DISPLAY/gate layer ON TOP of
  `alignedWeights`** (kept as the width/denominator engine) so the seg-82 streaming-partial fix
  + the `low_conf_from_index` gate are preserved — a partial is quality-blind and NEVER reaches
  startCertain (only the canonical 200 does). `marker-store.ts` = Zustand vanilla, monotonic
  (canonical sticky+preferred, partials only advance), rAF-transient + selector subs.
  `sentence-seek.ts` `snapIndexBiased` = asymmetric first interval (seg0↔seg1 75/25), existing
  `nearestSnapIndex` untouched.
- **PR3 server (marker stream):** `GET /api/snippets/[id]/clip/markers?seg=N` relays alignment
  progress. **NDJSON over `application/octet-stream` + `no-store, no-transform`** (Vercel
  gzip-buffers `text/*` → real EventSource/`text/event-stream` would buffer; octet-stream keeps
  cookie auth + x-request-id) → consume with a `fetch` ReadableStream reader, NOT EventSource.
  **PURE READ**: never writes a cache, never enqueues align (client poll floor owns enqueue +
  ready/exhausted settle) → client abort/reopen can't disturb a cache write (#118 invariant).
  Short bounded relay (maxDuration 30, ~25s) → `timeout` event → client reopens; only ADVANCING
  partials emitted. Owner-scoped via getSnippet. Row read = `src/lib/alignment-db.ts`
  `getLatestAlignmentReady` — SEPARATE module because it pulls node-`pg` and `alignment.ts` is
  client-reachable (pg must NOT leak to the client bundle).

**PR3-CLIENT — branch `feature/full-streaming-clip-client` off main, PR #141 (#140 merged).**
Done in 3 gated commits (estimate mode byte-for-byte; alignment-on via `test-alignment=1` cookie):
- **c1 delivery swap:** `useAlignment` opens a streaming `fetch` to `/clip/markers?seg=N` (NDJSON)
  for ENGAGED segs (active + pending-seek, new `streamSegments` prop = SnippetView
  `engagedSegments`) — partial→apply+flip `streaming` backoff, canonical→ready+stop, timeout→
  bounded reopen (MAX 4). REMOVED the Supabase Realtime subscription (`createBrowserClient` gone
  from the hook). /align poll stays the floor (enqueue + exhausted). Cookie-auth → WORKS ON
  PREVIEW (fixed the seg-115 Realtime-EXCEPTION poll pile-up). New client telemetry
  `align.stream_canonical`/`align.stream_status` (legacy realtime events kept till PR5).
- **c2a progressive scrubber (OWNER DECISION — supersedes #128 withhold for marker VISIBILITY):**
  `SeekUi` gains `seekable` (markers+seeker gate) + `biasedSnap`, both defaulting to old behaviour.
  Show markers + enable seeker once `allStartsDerived(deriveSegMarkers(active))` (a complete partial
  is enough), positions re-derive to certain as alignment lands; **clip-TIME readout STILL gates on
  `settled` (#128) → "--:--"**. `exhausted` still reveals (never hang). MiniPlayer `seekDisabled`
  keys on `seekable`; snapping uses `snapIndexBiased`/`nearestSnapBiased` with bias 0.75 (alignment)
  / 0.5 (estimate == old `nearestSnapIndex`). NOTE: the breathe-spec SETTLE test still passes — its
  pending phase has NO alignment so all-derived is false → withheld as before.
- **c2b pulsing-at-derived:** `refining.ts` `isCertain`→`isResolved` (start ≥ derived); a sentence
  stops breathing once a partial resolves its start (was canonical-only). SnippetView refiningKeys
  derives per-engaged-seg trust synchronously via `deriveSegMarkers` (canonical vs partial keyed on
  `alignReady` — never render-stale). sentence-0 is always derived (clip start) so never breathes.

DESIGN NOTE: the consumers derive trust SYNCHRONOUSLY via the pure `deriveSegMarkers` (avoids
useEffect-order staleness); the **zustand `markerStore` wrapper is currently UNUSED** — kept for a
future rAF-highlight refactor (the highlight already re-derives progressively via `weightsBySegment`,
so it's an optimization, not a behaviour gap).

**LIVE STREAMING TEE — branch `feat/live-streaming-tee`, PR #144 (open; #142 merged).** Fixes the
ACTUAL "full-streaming" gap: the tee was a buffered POST at synth-END (the #118 undici workaround),
so per-sentence markers couldn't land until the WHOLE paragraph synthesized (the 110–145s long-clip
hiccups). **#118 REVERSED:** undici's `fetch(body:ReadableStream,duplex:'half')` was the bug, NOT
"streaming is impossible" — a spike proved Node `http.request`'s writable body streams fine
(1s-spaced writes arrive 1s-spaced).
- **Vercel (`aligner-client.ts startAlignStream`):** tee via Node `https.request` — write PCM per
  `onPcm`, `end()` at synth-end; `end()` resolves on req `'finish'` (body flushed) so the route
  awaits before the serverless freeze; NDJSON response drained in bg (logging only). Auth header
  from the IdTokenClient (convert `Headers`→plain record for https.request).
- **Aligner (`app.py /align/stream`):** read the body INCREMENTALLY **in the request coroutine**
  (`async for chunk in request.stream()`) — the ONLY place uvicorn reliably pumps receive. NOT a
  detached `create_task` (#118 trap 1 → hang) and NOT the response generator (full-duplex-while-
  sending, h11 won't pump → hang; BOTH reproduce as a ReadTimeout in `test_stream_endpoint`). Parse
  header → start worker → feed PCM live → worker writes `alignment_ready` rows LIVE; the CLIENT gets
  them live via the marker stream (DB), so the NDJSON response returns AFTER the body — **no duplex
  needed**. Degrades gracefully to a synth-end burst if the platform buffers the outbound body
  (UNCONFIRMED whether Vercel forwards it unbuffered — validate on preview: `align.stream_partial`
  flowing DURING synth vs a burst at end). `test_stream_endpoint` covers buffered + chunked
  (header-spanning) bodies vs a real uvicorn (venv `/home/claude/aligner-venv` has torch+pytest).
- Also folds the #142 cap (90s) as a safety bound on top of live streaming.

**PARAGRAPH SPLIT CAP = 90s** (`plan-reading.ts MAX_SEGMENT_SECONDS`, was 180; PR #142). Markers
can't precede a clip's synth (tee aligns at synth-end pre-#144), so 90s splits long paragraphs into
~73s pieces at sentence boundaries → first piece aligns while the second synthesizes. With #144 live
streaming this is just a safety bound.

**POISON m4a (PR #142, `fmp4-validate.ts`):** a truncated/dropped synth cached an fMP4 with no `moov`
("moov atom not found") → ffmpeg+browser both reject; content-addressed → failed forever (segs
115/142 prod). `isValidFmp4` (ftyp+moov+≥256B) in `audio-cache`: getCachedAudio evicts poison (→
re-synth heals), putCachedAudio refuses to store it.

**LOG-READING GOTCHA:** a branch that does NOT touch `services/aligner` resolves `ALIGNER_URL` (git
lineage) to the **PROD** aligner → that session's aligner logs are `env: production`, NOT preview.
Only an aligner-touching branch (like #144) gets a tagged preview revision (`env: preview`). Check
the right env when reading `align.*`.

**PR4 XSTATE PLAYBACK MACHINE — branch `feat/playback-machine`, PR #145. Closes #130.** Done in 2 commits:
- **`src/lib/playback-machine.ts`** (pure, tick-driven; `xstate` 5.32.1, NO `@xstate/react` →
  vanilla `createActor`): `idle → acquiring → playing → paused`. **REQUEST handled from EVERY state
  with `reenter`** = the structural #130 fix (a scrub/pause-desynced player always cleanly restarts).
  Pure reducer — the component runs the ~120ms poll and sends `TICK{snapshot}`; the machine tracks
  derived timing in context + decides via guards (no real timers → 12 exhaustive unit tests). Ports
  EVERY resolver behavior: 65s ceiling→estimate, one-shot wedge-rebuild, buffer-goal lift + **reset on
  EVERY acquiring exit** (the replace/cancel cleanup → iOS-background-drop guard), durationFinal gate,
  audio-certainty gate, capped-to-buffered seek. All effects INJECTED (machine imports nothing).
- **SnippetView integration:** `seekToSentence` → `buildSnapshot` + `send REQUEST` (replaces the
  immediate/deferred split + the ~140-line resolver effect, both deleted). `engRef` (rebuilt each
  render for fresh closures) implements switchTrack/fadeDownPause/setBufferGoalTo/resetBufferGoal/
  rebuild/`land`; the actor is created once in a mount effect; `TICK` loop while acquiring; pending
  state mirrored to React **gated to change-of-value** (subscription fires every TICK self-transition
  → would re-render-storm otherwise). `LandParams.{resume,immediate}` reproduce immediate-tap-no-fade
  vs deferred/scrub-fade + the seek.resolved/timeout telemetry (deferred only) EXACTLY. Estimate-mode
  preserved by construction (certain=true when alignment off); guarded by the existing seek e2e; deep
  buffering/wedge/cold-stream behaviors are device/preview-only. tsc/lint/563 unit/182 api green.
  **GOTCHA (cost a CI red, fixed 28e985d):** the buffered-edge cap (`reachable = buffered − BUF_EPS`
  0.3s) is DEFERRED/timeout-only — the old immediate path NEVER capped (canLandImmediate already
  gates the target as buffered). Unifying applied the cap to the immediate land too; on the 0.512s
  `silence.m4a` e2e fixture a 0.249s target sat within 0.3s of the buffered end → seek pulled to
  0.212s, short of the sentence window. Fix: `capped = !opts.immediate && isCapped(s)` in `landParams`.
  Repro = lean Supabase + prod build + the sentence-seek spec; instrument with `localStorage.seekDebug='1'`
  to read `window.__seekLog` (kind/target/duration).

**PR-A MARKERSTORE WIRING — branch `feat/marker-store-wiring`, PR #149 (off main, post-#145).**
Promotes the monotonic MarkerStore (`src/lib/marker-store.ts`, DEAD since PR2 — nothing imported it)
to the SINGLE live source of progressive-trust markers. Before: 3 surfaces each re-derived inline per
render (`weightsBySegment`←alignedWeights; `activeSeekable`+`refiningKeys`←deriveSegMarkers). Now:
- **`src/hooks/useMarkerStore.ts`** (new): `feedMarkers(store,{segments,alignments,alignReady,enabled})`
  pure-folds the estimate floor for EVERY seg (always) + canonical(alignReady)/partial routing
  (alignment-on only) — exactly the old inline mapping; `useMarkerVersion()` = `useSyncExternalStore`
  over the store's `version` (NOT zustand's React bindings — vanilla store + RSES); `weightsAt(seg,base)`
  reads `getMarkers(seg).weights` with a base fallback.
- **SnippetView**: a reset-per-`snippet.id` effect + a feed effect (deps `[segments,alignments,alignReady,
  alignmentEnabled]` — all referentially stable across a version-only re-render, so NO loop even though
  `applyCanonical` bumps version unconditionally); the 3 signals read off the store in `markerVersion`-keyed
  memos.
- **`useSpokenScroll`**: optional `markerSource.weightsAt(seg)` read EACH rAF frame (transient, no React
  render) → highlight reflects a marker upgrade next tick; omitted by tests/estimate callers → prop path
  unchanged.
- **Estimate-mode byte-for-byte**: alignment off → only setEstimate → `weights===baseWeights`, starts
  `estimate` (sentence 0 always `derived`=clip start). Monotonic merge now guards the live path.
- This is the seam co-location's streamed partials feed into (`applyPartial` per row). New
  `marker-store-feed.test.ts` (7); 570 unit/182 api; full UI suite 113 (incl. sentence-refine-breathe
  alignment-on) green. NOTE: highlight was ALREADY ~marker-driven pre-PR-A (weightsBySegment used
  alignedWeights); PR-A's win is the single monotonic source + transient read, not a behavior change.

**PR-B ALIGN.LAG BENCHMARK — branch `feat/alignment-lag`, PR #150 (stacked on PR-A #149).**
The instrumentation to measure audio↔marker lag. BEFORE: only proxies — `scrub.settle.withheld_ms`
(anchored to paragraph-ACTIVE not audio-ready) + audio `ms_ttfa` (Vercel logs, no shared id to join
client marker events). Preview data showed cache HIT settles ~0ms but COLD clips 20–29s withheld
(the full synth-THEN-align pipeline — the exact thing co-location fixes). New event (alignment-ON
only, once per engaged seg): `align.lag {seg, cached, exhausted, ms_audio, ms_first_partial,
ms_all_derived, ms_final, lag_ms}`, all relative to t0=seg-engaged; **`lag_ms = ms_all_derived −
ms_audio`** = how far start-known markers trail audio. Pure folding in `src/lib/alignment-lag.ts`
(sticky/monotonic stamps; emit gated on a known audio anchor AND all-derived-or-exhausted);
`src/hooks/useAlignmentLag.ts` reads milestones off the MarkerStore + the player's `durationFinal`
audio-ready signal. Estimate mode inert (gated on alignmentEnabled). This is the co-location
before/after metric. Read on preview: `sentry-logs 'message:"align.lag"' --env preview --prefix '' -f
seg,cached,lag_ms,ms_audio,ms_all_derived`.

**REMAINING:**
- **Co-located synth+align** (owner-chosen, handed to a fresh worker — branch `feat/colocate-synth-align`):
  the true per-sentence-live fix. Aligner synthesizes (Gemini) + aligns live + ffmpeg-encodes fMP4 +
  streams it back through Vercel's `/tts` relay. Supersedes the #144 streamed tee (Vercel BUFFERS
  outbound request bodies — proven: aligner `align.stream_recv` at synth-END). Critical risk =
  ffmpeg fMP4 iOS-ManagedMediaSource parity (device-only) + the bit-for-bit/content-addressing concern
  (single encoder + bump the audio `format` token). #144 = close (superseded). Two client streams stay
  (audio→MSE, markers→DB-backed marker stream); co-location unifies only the PRODUCER.
- **PR5 cleanup — DONE, PR #151.** Retired the dead Supabase Realtime client path now that the
  same-origin marker stream is primary: deleted `/api/realtime/token` route + `src/lib/realtime-token.ts`
  (+ 2 tests; `SUPABASE_JWT_SECRET` had no other reader); dropped `align.realtime_token/_status`
  telemetry (no emitters); removed the `wss://*.supabase.co` CSP grant (kept `https://` for
  REST/auth/Storage; csp guard test flipped to assert wss GONE); migration
  `20260622120000_drop_alignment_ready_jwt_rls.sql` drops the unused JWT-claims RLS policy +
  `alignment_ready_is_owner` SECURITY DEFINER fn (service GUC owner-select policy = the relay's path,
  UNTOUCHED; backward-compat contract step); terraform removed `var.enable_realtime_alignment` +
  `SUPABASE_JWT_SECRET` SM data-source + Vercel env wiring + the `TF_VAR_` line in terraform.yml
  (operator can delete the SM secret). Fixed stale "Realtime is primary" comments → "marker stream".
  GOTCHA: deleting a route leaves a STALE `.next/types/app/.../route.ts` validator → tsc fails until
  `rm -rf .next`. CI fresh-builds so it's clean there.
- **REMAINING (only):** #129 deterministic-segmentation device re-verify — clean-load, open long doc,
  reach seg 126 → expect `audio_sec≈85` (device-only, can't do in CI).

**GOTCHAS this session (preview-deploy infra — all same root: terraform disables Vercel's
native git integration via `vercel_project.ignore_command`, so the CLI `--prebuilt`
`preview-deploy.yml` path must re-supply everything a Vercel-native build gave for free):**
- **Stable branch alias** was never managed (the `--meta githubCommitRef` auto-alias is a
  git-integration feature) → the FIRST deploy claimed `…-git-<slug>-<hash>` then cancelled when
  the next push superseded it → PR link served Vercel's "Deployment cancelled" 200-HTML page.
  Fixed: `preview-deploy.yml` now `vercel alias set`s a DETERMINISTIC `reader-app-<sanitized-
  branch>.vercel.app` and re-points it each push. For this branch:
  `reader-app-feature-full-streaming-clip.vercel.app`. (`vercel alias set` is permission-gated
  for the agent.) See [[feedback-pr-preview-url]].
- **Client Sentry was OFF on every preview** — `vercel pull` does NOT materialise SENSITIVE env
  values (write-only), so the `--prebuilt` build dropped `NEXT_PUBLIC_SENTRY_DSN` → SDK
  tree-shaken out (sentry-config.ts gates on a build-INLINED DSN) → ZERO client telemetry
  (web_vital/seek.*/align.*) from previews, regardless of Brave. (Same applies to the other
  sensitive `NEXT_PUBLIC_*`: Supabase URL/key — client realtime is silently off on previews too;
  not fixed here since PR3 drops the realtime client + those come from tfvars not SM.) Fixed:
  `preview-deploy.yml` sources `SENTRY_DSN` from Secret Manager (gcloud already authed) and
  injects it + `NEXT_PUBLIC_VERCEL_ENV=preview` into the build env before `vercel build`.
  Best-effort. OPERATOR: needs the CI SA to have `secretmanager.versions.access` on `SENTRY_DSN`
  (build warns + no-ops otherwise). DIAGNOSIS TIP: server-side logs (aligner Python SDK, Vercel
  `logger`) are immune to all this — validate the foundation from those; client telemetry is the
  thing that vanishes.
- Pinned `supabase/setup-cli` in **migration-check.yml + release.yml** too (were still `latest` →
  the same rate-limit SPOF that ci.yml had already pinned; it failed this branch's Migration
  dry-run — NOT a code failure).
- Aligner Python tooling on this VM: venv at **`/home/claude/aligner-venv`** has pytest + httpx +
  numpy + **torch** → run `/home/claude/aligner-venv/bin/python -m pytest services/aligner/tests/`
  for the full (incl. torch-gated) aligner suite. System `python3` has no pip/pytest.
- Aligner deploys via CI now (no operator step, changed 2026-06-21 `8d54317`): a PR touching
  services/aligner auto-builds a `--no-traffic` tagged Cloud Run revision; merge re-pins traffic.
