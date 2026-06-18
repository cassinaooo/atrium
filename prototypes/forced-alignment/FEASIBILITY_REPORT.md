# Forced-alignment feasibility — torchaudio CTC for TTS sentence-seek

**Question:** Can we get real per-word/sentence timestamps by force-aligning the known
transcript to Gemini-TTS audio, accurately and fast enough on CPU — and do we need a GPU?

**Verdict: GO. Forced alignment works and is accurate (median ~16 ms sentence-boundary
error). CPU is sufficient; a GPU is overkill.** One caveat that changes the recommendation:
**`MMS_FA` weights are CC-BY-NC 4.0 (non-commercial) — do NOT ship them.** Use the
MIT-licensed English `WAV2VEC2_ASR_BASE_960H` instead — same algorithm, equivalent accuracy
on English, faster and smaller. Align **per paragraph** (as prod already synthesizes), not
per whole-section.

---

## What was benchmarked

- **Corpus:** the subsection *"The years of the Second Vatican Council"* (¶33–36) of the
  encyclical *Magnifica Humanitas* — pulled from prod Supabase
  (`snippets.body_markdown`, id `efce3ab4…`), run through the app's **exact**
  `markdownToSpeakableText` (marked + tag-strip), footnote citation markers stripped,
  collapsed into **one paragraph = 965 words / 32 sentences** (the stress case).
- **Audio:** synthesized with the prod pipeline params — Gemini `gemini-3.1-flash-tts-preview`,
  **Orion** voice, 24 kHz mono L16 PCM → encoded **AAC-LC in MP4** → decoded back to
  **16 kHz mono** for the aligner. Resample verified: 333.56 s PCM = 333.57 s m4a =
  333.568 s 16 k WAV (8 ms AAC priming pad — negligible, **no offset**).
  *(Deviation from prod: ffmpeg's AAC encoder instead of the vendored vo-aacenc WASM, and
  plain MP4 vs fragmented-MP4 — immaterial to alignment; the lossy-AAC acoustic realism is
  the same.)*
- **Clips (latency curve):** 6.95 s, 35.84 s, 163.29 s, 333.57 s.
- **Aligner:** `torchaudio.pipelines.MMS_FA` (model + tokenizer + aligner), CPU-only
  torch 2.12 / torchaudio 2.11. Cross-checked against `WAV2VEC2_ASR_BASE_960H` +
  `torchaudio.functional.forced_align`.
- **Ground truth:** the repo's `scripts/audio-boundaries.mjs` (decodes in Chromium, finds
  real inter-sentence pauses by RMS — no model involved). Word content cross-checked with
  Gemini 2.5 ASR on cut slices.

---

## Accuracy (primary result)

**Sentence-boundary error** = |aligner sentence-start − nearest real acoustic pause|,
on the 333 s clip vs the 59-pause reference (`minGap 0.45`):

| metric | value |
|---|---|
| median | **16 ms** |
| p90 | **34 ms** |
| max | **58 ms** |
| within 100 ms | **30 / 30** boundaries |
| boundaries matched 1:1 to a distinct pause | **31 / 31** |

*(stats exclude one sentence — see "the one bad sentence" below — which was a **TTS**
defect, not an alignment error.)*

- **Monotonic**, 0 ordering breaks. Aligned span 0.34 → 333.47 s ≈ full clip duration.
  Median word duration 200 ms (sane speech rate).
- **Word content** (7 full-sentence slices, Gemini-ASR'd vs known text): 100 % word recall
  on 4/7, 91 % and 96 % on 2 more (minor ASR mis-hearing of function words), 44 % on the
  one TTS-corrupt sentence. Regnal-numeral normalization confirmed correct — the audio
  says *"paul the sixth"*, and the aligner matched it.

### The one "bad" sentence proves robustness, not weakness
The final sentence had a ~960 ms error and near-zero word scores. Cause: **Gemini TTS
truncated/garbled the last ~9 words** of the 965-word single call (audio ends at *"…no
person or people"*; ASR of the tail returns gibberish — *"no possible way"*) **despite
`finishReason: STOP`**. The aligner was handed 16 words for audio containing ~7, crammed
the missing tail into 1.8 s, and **flagged it with confidence ≈ 0**:

| region | median per-word score | % words scoring < 0.5 |
|---|---|---|
| good audio (<330 s, 956 words) | **0.96** | 4.5 % |
| TTS-corrupt tail (≥330 s, 20 words) | **0.01** | 95 % |

→ The per-word **confidence score is a reliable quality gate** for "audio ≠ text". This is
a strong point in favor of forced alignment over the current blind char-weight estimate.

---

## Latency / CPU  (4× Intel Xeon @ 2.20 GHz, CPU-only)

| clip | audio | **MMS_FA** emit / RTF | **MIT wav2vec2** emit / RTF |
|---|---|---|---|
| probe | 6.95 s | 3.66 s / **1.9** | — |
| clip_30 | 35.84 s | 20.1 s / **1.8** | 8.1 s / **4.4** |
| clip_150 | 163.29 s | 161.8 s / **1.0** | — |
| big | 333.57 s | 582 s / **0.6** | 181 s / **1.8** |

The **MIT wav2vec2 model stays ≥ RTF 1.8 even on the pathological 333 s single-shot** (3×
faster than MMS_FA there) at 5.8 GB peak RAM (vs MMS's 8.8 GB) — another reason to prefer it.

- The **`forced_align` step itself is trivial: < 2.2 s on every clip.** All the cost is the
  acoustic-model **emission**, whose transformer self-attention is **O(T²)** in clip length
  → RTF *degrades* as clips get longer (break-even ~160 s for MMS).
- **Model load (warm disk): ~5–7 s.** Cold first run also downloads weights.
- **Peak RAM:** MMS_FA 2.6 GB on short clips, **8.8 GB on the 333 s single-shot**;
  MIT wav2vec2 1.2 GB.
- **Implication:** never align a whole 5-min section in one shot. **Align per paragraph**
  (prod already does per-paragraph TTS, `?seg=N`) — clips are ~10–90 s, squarely in the
  high-RTF / low-RAM regime.

**GPU verdict: not needed, would be overkill.** Alignment is a **one-shot, cacheable**
cost per paragraph (cache it content-addressed exactly like the audio). At per-paragraph
sizes the MIT model runs at **RTF ≈ 4+** on 4 modest CPU cores (a 30 s paragraph aligns in
~7 s), and `forced_align` is sub-second. A GPU would drop seconds to tens of ms but buys
nothing for a cached one-time job. Spend nothing on GPU.

---

## License (decisive)

- **`MMS_FA` = CC-BY-NC 4.0 — NON-COMMERCIAL.** Confirmed in torchaudio source
  (`dl.fbaipublicfiles.com/mms/torchaudio/…`, *"Scaling Speech Technology to 1,000+
  Languages"*). **Do not ship it** in a commercial app.
- **Recommended alternative: `WAV2VEC2_ASR_BASE_960H` — MIT license**, English, 94 M params,
  361 MB. Uses the same `torchaudio.functional.forced_align`. On clip_30 its word-starts
  matched MMS_FA within **median 20 ms / max 60 ms (93/93 within 100 ms)** — **equivalent
  accuracy on English**, while **faster (RTF 4.4 vs 1.8), smaller (361 MB vs 1.2 GB), and
  lighter (1.2 GB vs 2.6 GB RAM)**. MMS_FA only wins if you need non-English languages.

---

## Gotchas (ranked)

1. **Chunk long audio.** Single-shot emission is O(T²): slow, RAM-heavy (8.8 GB @ 333 s),
   and the alignment *degrades at the tail* of very long clips. Align per paragraph.
2. **Long single-call TTS is unreliable at the tail.** The 965-word call dropped/garbled
   its last 9 words with `finishReason: STOP`. Synthesize (and align) per paragraph; use
   the alignment confidence score to detect audio≠text.
3. **Transcript normalization must match what's SPOKEN.** Expand digits and **roman regnal
   numerals** to spoken form: `"Paul VI"→"the sixth"`, `"John XXIII"→"the twenty three"`,
   `"33."→"thirty three"`. The MMS/960H vocab has **no digits**; apostrophe **is** in-vocab
   (keep contractions). Verified against ASR.
4. **OOV:** MMS has a `*` star token for OOV; base wav2vec2 has none — but after
   normalization every char is in-vocab, so it's a non-issue. Latin tokens (*Gaudium et
   Spes*, *Iustitia et Pax*) aligned fine.
5. **Resample correctness:** decode 24 k→16 k and **verify durations match** (they did, to
   8 ms). Note: `torchaudio.load` now requires TorchCodec in 2.11 — load WAVs with
   `soundfile` (or decode via ffmpeg) instead.
6. **Strip footnote citation markers** (`[27]`) from `body_markdown` before TTS — otherwise
   they get spoken.

---

## Granularity for sentence-seek

Produce **word-level** timestamps (that's the aligner's native output and the robust unit),
then **fold to sentences using the SAME boundaries the UI uses** (`sentence-split.ts`'s
`Intl.Segmenter` per block): sentence start = its first word's start. This drops straight
into the existing sentence-seek UI (replacing the char-weight *estimate* in
`sentenceStartFractions`) and keeps word-level timing in reserve for future word highlighting.

---

## Bottom line

**GO** on torchaudio forced alignment — but ship **`WAV2VEC2_ASR_BASE_960H` (MIT)**, not
`MMS_FA` (CC-BY-NC). Run it **per paragraph on CPU**, cache the result content-addressed
like the audio. It replaces the blind char-weight estimate with **~16 ms-accurate** real
timestamps, costs a few CPU-seconds per paragraph once, needs **no GPU**, and its confidence
score doubles as an audio/text-mismatch detector.
