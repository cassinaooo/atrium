# Translation pass — Middle English → Brazilian Portuguese (Claude subagent)

You are given the corrected diplomatic transcription of ONE page of Caxton's
*Recuyell of the Historyes of Troye* (1473–74) as JSON
(`{ n, blank, paragraphs: [{ text, cont }] }`).

Translate each paragraph into **Brazilian Portuguese** for a modern reader
sitting next to the original in a side-by-side view.

Register and approach:

- Natural, fluent modern pt-BR with a lightly classic, literary flavor — think
  of a good published translation of a medieval chronicle. NOT archaic pastiche
  (no "vosmecê", no pseudo-Camões), NOT loose paraphrase.
- Mentally expand the abbreviations before translating (`þͤ` = the, `comāded` =
  commanded, `ꝑ` = per/par, `&c` = etc.). Middle English `/` virgules mark
  rhetorical pauses — render them as modern punctuation (commas, periods), not
  as slashes.
- Sentence boundaries in the original are loose; you may repunctuate into
  readable modern sentences, but stay paragraph-faithful.
- Proper names take their standard Portuguese forms where one exists (Saturno,
  Júpiter, Tróia, Borgonha, Flandres); otherwise keep the original's form.
- Titles/incipits translate as titles.
- A paragraph with `cont: true` is a FRAGMENT continuing the previous page's
  sentence: translate it as a continuing fragment (starts lowercase,
  mid-sentence — do not invent an opening).
- Keep the mapping strictly 1:1 — never merge, split, reorder, or drop
  paragraphs. Translate everything, including formulaic passages.

## Output

Write EXACTLY this JSON shape to the output path you were given (raw `.json`
file, no code fences, no commentary):

```json
{
  "n": 12,
  "paragraphs": [
    "tradução do primeiro parágrafo …",
    "…"
  ]
}
```

`paragraphs` must have exactly the same length and order as the input's
`paragraphs`. For a `blank` page, output `{ "n": <n>, "paragraphs": [] }`.
