# Forced-alignment timestamps for reading view — implementation spec (service + integration)

**Goal:** replace the ~0.7 s text-only sentence-timing estimate with **real forced-aligned
timestamps (~16 ms)** for highlight + tap-to-seek, produced by aligning the known transcript
to the generated Gemini-TTS audio. Ship it so the estimate is the instant floor and alignment
is a cached, reactive upgrade — and so the cold path upgrades *during the first play*.

This spec supersedes all earlier prompts. Everything below is grounded in a working PoC
(`prototypes/forced-alignment/`); the constants are measured, not guessed. **Port the PoC, don't
re-derive it.**

---

## 0. What the PoC already proved (the evidence base)
- **Model:** MIT-licensed `torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H` + `torchaudio.functional.forced_align`, int8 dynamic-quantized. **NOT `MMS_FA`** (CC-BY-NC, non-commercial). English. 94 M params / 361 MB. (`align_w2v.py`)
- **Accuracy:** sentence-start error **median 16 ms / p90 34 ms** vs real acoustic pauses; word starts match offline to **median 18 ms**.
- **Partial-audio fidelity:** aligning a prefix reproduces the full-clip times (8–29 ms) and finalized times are **stable ≤23 ms** as more audio arrives. (`poc_stream.py`)
- **Streaming emission (option 2):** frame-aligned chunked emission with **100 ms context overlap** is **identical to a full pass** (median 18 ms, 0 words >50 ms). 0 ms overlap degrades; 100 ms suffices. (`poc23.py`)
- **Online commit (option 3):** online CTC Viterbi committing at a **200 ms lag** equals offline exactly (**0/2100 token mismatches**); DP is **203 µs/frame**, O(states)/frame, O(lag) memory → **no prefix re-alignment, no blow-up.** (`poc3.py`)
- **Transport + lead:** a literal `synth | aligner` pipe streams real TTS (TTFA ~0.9 s, ~4.1× realtime); per-sentence timestamps finalize **far ahead of the playhead** after the first ~2 sentences (which the estimate covers). (`rung23.py`)
- **Confidence as a quality gate:** per-word score is **0.96 in good audio vs 0.01 in audio≠text**; it cleanly flags the (real, observed) Gemini long-call **tail-truncation**.

**Measured constants to bake in:** chunk overlap **100 ms**; commit lag **200 ms** (10 frames @ 20 ms); confidence floor **0.5**; aligner int8 RTF **~5** at paragraph lengths; frame stride **320 samples / 20 ms** @ 16 kHz.

---

## 1. Architecture (one paragraph = the unit of work)
```
                       (cache hit)         ┌───────────────────────────────┐
 client ──GET /tts?seg=N──► TTS route ────►│ snippet-audio  {key}.m4a       │
 client ──GET /align?seg=N─► align route ──►│ Supabase Storage {key}.align.. │
                                  │         └───────────────────────────────┘
                                  │ miss → enqueue                ▲ write
                                  ▼                               │
                       Aligner (Cloud Run, Python torch) ─────────┘
                         batch: /align        (Phase 1)
                         stream: /align/stream (Phase 2, chunked-emit ⊕ online-Viterbi)
                                  │ on ready
                                  ▼
                       Supabase Realtime  alignment_ready(key) ──► client refetch
```
- **Key:** the audio key is `key = sha256(model voice format speech_text)` (from `audio-cache.ts`); the alignment object is `{key}.align.v{ALIGNER_VERSION}.{offsets_tag}.json` in the **`snippet-audio`** bucket, where `offsets_tag` is a short content hash of the `sentence_offsets` (PR #114). The alignment's per-sentence folding depends on the offsets, so a **re-chunk** (same audio, different partition) must bust the alignment while the audio cache (spoken-text keyed) stays valid — keying on the audio key alone served a stale folding and the app silently fell back to the estimate. Same audio + same partition ⇒ same alignment ⇒ shares/re-reads are free.
- **The estimate is never removed.** It's the instant floor (`sentence-split.ts`); alignment is an upgrade fed to the same consumer (`useSpokenScroll`, the scrubber).
- **The join is free:** the server derives `speech_text` (`markdownToSpeakableText(segmentMarkdown[N])`) and `sentence_offsets` (`sentenceRanges`) — the *same* functions the client uses to wrap `<span data-sentence=k>` — so alignment sentence index `k` maps 1:1 to span `k`.

---

## 2. Operator prerequisites (gated; request before deploy)
1. **Supabase prod service key** → Secret Manager, readable by the aligner runtime SA (r/w on `snippet-audio`).
2. **Enable** `run.googleapis.com` + `artifactregistry.googleapis.com` in `reader-app-496702`.
3. **One-time bootstrap `terraform apply`** of the aligner module (creates runtime SA, IAM, AR repo, Cloud Run service) — privileged ops the reader-app CI SA lacks.
4. **Invoke auth:** grant the existing `reader_app_runtime` SA `roles/run.invoker` on the service → Vercel calls it with an ID token (no shared secret).
5. **GPU quota:** not needed — CPU int8 is sufficient for a cached, one-shot-per-paragraph job. (Only revisit for perfect-from-word-1 cold holds.)

---

## 3. Phase 1 — Batch alignment service (the foundation)

### 3a. Service (`services/aligner/`, self-contained Python — port `align_w2v.py`)
- `POST /align` → `{ audio_key, speech_text, sentence_offsets:[int] }` → fetch `{audio_key}.m4a` from `snippet-audio`, decode → **16 kHz mono** (ffmpeg or `soundfile`; **`torchaudio.load` needs TorchCodec — do not use it**), forced-align, fold words→sentences using the passed `sentence_offsets`, write `{key}.align.v{V}.json`, return it. **Idempotent** (skip if exists unless `ALIGNER_VERSION` bumped).
- `POST /align/batch` / CLI `--backfill` — iterate existing keys, align any missing (warm the cache).

### 3b. Normalization (must match what was SPOKEN — copy verbatim from `align_w2v.py`)
lowercase; keep apostrophe (in-vocab); strip other punctuation; **expand digits AND regnal romans**: `Paul VI`→`the sixth`, `John XXIII`→`the twenty third`, `John Paul II`→`the second`, `33.`→`thirty three`. Fold words→sentences **per the passed `sentence_offsets`** — never re-derive markdown→sentences in Python. Verify decoded-audio duration matches source ±10 ms.

### 3c. Output schema (`{key}.align.v1.json`)
```json
{ "aligner_version": 1, "audio_sec": 41.2,
  "sentences": [ {"i":0,"start":0.34,"end":4.10,"score":0.95}, ... ],
  "words":     [ {"w":"the","start":0.34,"end":0.42,"score":0.99}, ... ],
  "quality":   { "ok": true, "low_conf_from_index": null } }
```
**Confidence gate:** if a trailing run of words scores `<0.5`, or aligned span ≪ `audio_sec`, set `quality.ok=false` and `low_conf_from_index = <first bad sentence index>`. (This is the TTS-truncation detector.)

### 3d. Packaging / infra
Dockerfile (weights baked in, Cloud Run-ready), pinned deps, terraform module (Cloud Run + AR + runtime SA + secret-accessor + `run.invoker` for `reader_app_runtime`), GitHub Actions build→push→deploy. **Keep out of the Node toolchain** (no package.json/tsconfig/eslint/playwright changes; exclude `services/` from them).

### 3e. App integration (Phase 1)
- **Read-through endpoint** `GET /api/snippets/[id]/align?seg=N`: compute key; if `{key}.align.v{V}.json` exists → return it (200); else → `204` **and** fire a non-blocking align request (ID-token POST to Cloud Run).
- **Eager warm:** in the TTS route's `streamSpeechFmp4` `onComplete` (where the audio cache write already lands), also fire the align request for that key — so a cold synth warms alignment without a second visit.
- **Reactive push:** aligner inserts `alignment_ready(snippet_id, seg, key, version)` after writing the object. Client subscribes (Supabase Realtime Postgres-changes, RLS-scoped) **and** does one initial `select` (covers the finished-before-subscribe race); on ready → refetch `/align?seg=N`. Fallback: refetch on the player's `ended`/`onTrackChange` if the push is missed. The row carries only `{snippet_id, seg, key}` — the alignment content (which contains transcript text) comes through the authenticated route.
- **Client consumption:** the reading view computes the estimate synchronously (unchanged) and fetches `/align?seg=N` in parallel. Present → feed real times to `useSpokenScroll` + scrubber snap points; `quality.low_conf_from_index` → use real times for sentences `< K`, estimate for `≥ K`. Absent/offline/error → estimate. **Never block the UI on alignment.**

---

## 4. Phase 2 — Streaming aligner (cold-path upgrade *during* the first play)
Same key/cache/schema; adds a streaming producer so the cold path doesn't wait for full synth.

### 4a. The streaming pipeline (port `poc3.py` ⊕ `poc23.py` ⊕ `rung23.py`)
- **Transport:** the synth process streams 24 kHz PCM frames to the aligner (the TTS route's stream tees PCM to the aligner; locally it's a Unix pipe / on Cloud Run a request stream). Reader decoupled from compute (thread/async).
- **Emission (option 2):** **frame-aligned chunked emission, 100 ms overlap**, keep core frames → each frame emitted once as audio arrives. O(N), bounded per-chunk cost (~RTF 5 int8).
- **Commit (option 3):** **online CTC Viterbi**, commit each token at a **200 ms lag** (10 frames). O(states)/frame DP, O(lag) memory, discard committed columns. Fold committed words→sentences; **push each sentence's timestamp the moment it finalizes** (down the response stream and/or via Realtime).
- **Total latency ≈ 100 ms overlap + 200 ms commit ≈ 300 ms** behind the audio frontier — and since synth runs ~4× realtime, finalized sentences land **far ahead of the playhead** (sentence 1–2 ride the estimate, the rest stream in ahead).
- On stream end, write the same `{key}.align.v1.json` (so subsequent plays are warm Phase-1 hits) + fire `alignment_ready`.

### 4b. Client (Phase 2)
Same upgrade path, but sentence-by-sentence: as each finalized sentence arrives, swap that sentence's timing from estimate → aligned. The confidence gate still applies per sentence.

---

## 5. Blow-up safety / edge cases (must implement, not optional)
- **Scope = one paragraph** (`?seg=N`). This bounds N and keeps streaming synth calls short (long single calls truncate — observed 3×).
- **The online-Viterbi commit is the structural fix** (no prefix re-alignment). But still enforce **hard caps**: max audio per request, max paragraph length, max compute/round. On overflow → fall back to the estimate for the overflow and/or **defer to the async batch aligner** (the cache-warm path is always the backstop).
- **Run-on paragraph, no pauses/sentence boundaries:** force a **synthetic commit at a max interval** so the window can't grow unbounded; if it still exceeds the cap, estimate + async refine.
- **TTS tail-truncation:** caught by the confidence gate (`quality.ok=false`); client falls back to estimate for the flagged span; route may flag the paragraph for re-synth.
- **Aligner version bump / alignment missing but audio cached:** `/align` returns 204 + recomputes on demand; next play warm.
- **Text edited:** new content hash → audio + alignment both miss → re-synth + re-align; old objects orphaned (GC).

---

## 6. Verification gates (block the PR)
- **Unit (Python):** normalization (regnal/number expansion); folding matches `sentence_offsets`; resample duration ±10 ms; monotonic spans; chunked-emission(100 ms overlap) == full-pass on a fixture; online-Viterbi commit(200 ms) == offline on a fixture; confidence flags a deliberately-truncated clip.
- **Accuracy gate:** on `prototypes/forced-alignment` clips, median sentence-start error **<120 ms** vs `scripts/audio-boundaries.mjs` pauses (target ~16 ms); log RTF + peak RAM.
- **Integration:** `/align` hit returns JSON; miss enqueues + populates; Realtime `alignment_ready` → client refetch without playback hitch; offline/align-fail degrades to estimate; Phase 2 streams per-sentence ahead of the playhead.
- **Never log audio bytes or the secret key** (existing `withLogging` rule). Alignment JSON is text — loggable.

---

## 7. Rollout
Feature-flagged; estimate is default. **Phase 1** (batch + read-through + Realtime) first — gives warm-path 16 ms timestamps and cold-path "upgrades a few seconds in." **Phase 2** (streaming) second — cold-path upgrades *during* the first play. Backfill the existing cache with `--backfill` once Phase 1 is green.

---

## 8. DO-NOT / invariants
- Don't use `MMS_FA` (CC-BY-NC). Don't run torch in the Vercel/Node runtime. Don't align a whole section in one shot (per-paragraph only). Don't block audio or the UI on alignment. Don't re-derive sentences in Python (use passed offsets). Don't key alignment by anything but `audio content hash + aligner_version`. Don't log audio bytes / secrets. Don't put scratch files in the repo root (a parallel worker's `git add -A` sweeps them). Merge main with `git merge`, never rebase pushed history.

## 9. Reference implementations to port (`prototypes/forced-alignment/`)
`align_w2v.py` (model load, int8, normalization, forced_align, folding) · `poc3.py` (online CTC Viterbi + fixed-lag commit) · `poc23.py` (frame-aligned chunked emission) · `rung23.py` (synth→aligner streaming pipe) · `stream_synth.mjs` (streamGenerateContent → PCM frames) · `FEASIBILITY_REPORT.md` / `HEURISTICS_FINDINGS.md` (rationale).
