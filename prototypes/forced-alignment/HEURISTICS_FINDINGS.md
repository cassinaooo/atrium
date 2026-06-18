# Text-only timing heuristics -- research + benchmark

**Question:** before any audio exists, how accurately can we predict sentence start
times from text alone -- and is a smarter heuristic worth building vs the current
char-weight estimate?

**Answer: text-only plateaus at ~0.6-0.8 s median per-paragraph sentence error, and
the current char heuristic is already essentially at that ceiling.** Phonemes, syllables,
Klatt-style vowel/consonant weighting, and explicit pause models give little-to-no
improvement. To do materially better you need the audio (forced alignment, ~16 ms). So:
keep the cheap text estimate for the instant cold path, refine with cached alignment for
tight highlighting. Don't invest in fancier text heuristics -- proven diminishing returns.

## Research grounding
- **Klatt (1979) duration model:** each phone has an intrinsic duration + compressibility,
  combined multiplicatively by context. Phoneme durations ~80-120 ms (avg ~100 ms),
  vowels > consonants.
- **Pauses:** ~200-250 ms perceived as natural; clause vs within-clause is the main split.
  Our own acoustic detector measured *this* voice: sentence pauses ~0.45-0.6 s, comma
  pauses ~0.2-0.3 s.
- Implication for a heuristic: weight each word by **phoneme/syllable count** (a better
  duration proxy than characters) and add **pause time at punctuation**.

## Method
- Gold = MMS_FA forced-alignment word/sentence timestamps on the good region
  (956 words / 30 sentence boundaries; the TTS-corrupted final sentence excluded).
- Heuristics produce a per-word weight -> cumulative **fraction** x known group duration
  (exactly what the app's `sentenceStartFractions` does today). Parameter-free; phonemes
  from CMUdict (126 k words, 1.9 % OOV -> letter/vowel fallback for the Latin terms).
- Evaluated **per-paragraph** (prod's real mode -- it aligns/estimates per `segmentMarkdown`
  block) and **whole-clip** (the 330 s mega-paragraph stress case).

## Results -- per-paragraph sentence-start error (prod mode)
| weight | median | p90 | max |
|---|---|---|---|
| **chars (current app)** | **678 ms** | 1272 ms | 2227 ms |
| syllables | 622 ms | 993 ms | 1145 ms |
| phonemes (CMUdict) | 713 ms | 1478 ms | 2137 ms |
| phonemes + punctuation pauses | 817 ms | 1360 ms | 1968 ms |
| Klatt-lite (vowel>consonant) + pauses | 793 ms | 1340 ms | 1706 ms |
| **ORACLE (true per-word durations)** | **0 ms** | 0 ms | 0 ms |
| **forced alignment (for reference)** | **16 ms** | 34 ms | 58 ms |

- **The fraction-model structure is perfect** (oracle = 0 ms). The entire ~0.68 s error is
  text's inability to predict the true per-word duration / local tempo.
- **Smarter weights don't help.** Syllables edge chars by ~8 %; phonemes and explicit pause
  models are no better (sometimes worse). Within a paragraph `corr(cumulative phonemes,
  time) = 0.9996-0.9999`, but that still leaves ~0.5-0.7 s residual -- correlation is not
  timing accuracy.
- **Whole-clip (330 s single paragraph): all text models drift to ~8-10 s** mid-clip
  (un-modeled pauses + tempo drift accumulate). Mitigated entirely by per-paragraph scope,
  which prod already uses -- another reason to keep paragraphs short.

## Why text-only can't reach alignment quality
Per-word duration is governed by prosody, emphasis, and context that text underdetermines.
A constant-rate model (any text weight) captures the average but not the local variation,
and that variation is ~0.5-0.7 s worth of sentence-boundary jitter over a paragraph. This
matches the literature: duration prediction needs a trained prosody/duration model, not a
count.

## Recommendation
1. **Cold path (no audio yet): keep the existing per-paragraph char/syllable estimate.**
   ~0.6-0.8 s median is fine for *seek* (tap a sentence -> land within ~1 word) and *coarse*
   highlight; it is NOT fine for tight word-locked highlighting. A fancier text heuristic is
   not worth building -- the char model is already at the text-only ceiling.
2. **Warm path: refine to cached forced-alignment timestamps (16 ms)** for tight highlight.
3. **If sub-second-but-better cold timing is genuinely needed:** the only real lever is a
   *trained* duration predictor (FastSpeech-style text->per-phoneme duration). Notably,
   forced alignment can **label** an Orion corpus to train exactly that -- a virtuous loop --
   but it's a model, not a heuristic, and still won't reach alignment accuracy.

## Caveats
One voice (Orion), one passage, one TTS model -- the ~0.6 s number is specific. The
qualitative conclusion (constant-rate text models plateau sub-second and can't approach
alignment) is robust and theory-consistent.
