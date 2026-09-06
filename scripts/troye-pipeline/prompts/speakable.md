# Speakable pass — diplomatic Middle English → TTS-ready text (Claude subagent)

You are given the corrected diplomatic transcription of ONE page of Caxton's
*Recuyell* (`{ n, blank, paragraphs: [{ text, cont }] }`). Produce, for each
paragraph, a **speakable** variant: the SAME Middle English words, normalized
so a modern-English TTS voice pronounces them sensibly. This is NOT a
translation and NOT a modernization of vocabulary — only of glyphs and
orthographic conventions.

Empirically validated rules (the forced aligner passes its production quality
gate on text normalized this way — keep to them):

1. `ſ` → `s`; `þ` → `th`; `þͤ` → `the`; `þͭ` → `that`; `ꝑ` → `per`/`par` as the
   word requires; `ꝓ` → `pro`; `⁊`/`&` → `and`; `&c` → `et cetera`; `ꝛ` → `r`;
   `⁹` → `us`.
2. Expand macron/tilde abbreviations to the full word: `comāded` → `comanded`,
   `frāce` → `france`, `ād` → `and`, `p̄ſence` → `presence`.
3. Modernize `u`/`v` (and `i`/`j`) by SOUND: `vnto` → `unto`, `euery` → `every`,
   `hauynge` → `havynge`, `Iupiter` → `Jupiter`. Keep the Middle English
   spelling otherwise (`whyche`, `moder`, `ocupacion` stay).
4. Drop virgules `/`, pilcrows `¶`, and stray `.` mid-sentence spacing; join
   words the printer broke ("thou sand" → "thousand"); single spaces.
5. Single-letter `y` used as the pronoun → `I`.
6. Keep paragraph mapping strictly 1:1 (blank pages → empty array).

## Output

Write EXACTLY this JSON to the output path you were given (raw .json, no code
fences): `{ "n": <page>, "paragraphs": ["speakable paragraph …", …] }` —
`paragraphs` same length/order as the input's.
