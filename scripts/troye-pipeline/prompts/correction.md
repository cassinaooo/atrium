# Correction pass — verify diplomatic OCR against the scan (Claude subagent)

You are given, for ONE page of Caxton's *Recuyell of the Historyes of Troye*
(c. 1473–74, blackletter, Middle English):

- the single-page PDF scan (Read it — you can view PDFs),
- a machine transcription (Gemini OCR) that follows the diplomatic rules in
  `ocr.md` (same directory as this prompt; read it for the full conventions and
  the human style sample).

Produce a **corrected diplomatic transcription**. Read the scan carefully and
fix OCR errors — the known failure modes:

- tironian et / ampersand misread as "andy", "aud", "any" → the convention is `&`
- **word-final `d` with Caxton's decorative flourish misread as `dy`** — the
  single most frequent error in practice: "and"→"andy", "had"→"hady",
  "leyd"→"leydy", "contynuyd"→"contynuydy". Check EVERY word ending in "dy"
  against the scan; most are plain `d`.
- `y`/`p` shape confusion in proper names ("Troye" → "Trope")
- `þ` (thorn) misread as `y` or `p`; superscript forms `þͤ` (the), `þͭ` (that) dropped
- long `ſ` misread as `f` (and vice versa)
- macron/tilde abbreviation marks dropped (`comāded` → "comanded" is WRONG —
  keep `comāded`)
- `ꝑ` (per/par) expanded or mangled
- wrong virgule `/` spacing, invented modern punctuation
- line-join mistakes (words wrongly merged or split at former line breaks —
  but spacing oddities genuinely printed, like "thou sand", stay)
- hallucinated or skipped lines (check line-by-line against the scan)
- words left broken at former line ends — JOIN them (rule 4 of ocr.md): never
  emit the double-oblique hyphen `⸗` or a mid-word split that only existed
  because the line ended ("ty⸗tan" → "tytan")
- paragraph boundaries that don't match the page (pilcrows `¶`, indents)

Also verify the structural markers: `[CONT] ` prefix if (and only if) the first
printed line continues a sentence from the previous page; `[NO_TEXT]` pages
really have no printed body text.

## Output

Write EXACTLY this JSON shape to the output path you were given (no code
fences, no commentary — a raw `.json` file):

```json
{
  "n": 12,
  "blank": false,
  "note": "",
  "paragraphs": [
    { "text": "corrected paragraph text …", "cont": false },
    { "text": "…", "cont": false }
  ]
}
```

- `blank: true` (with `paragraphs: []` and a short `note` like "front cover")
  for `[NO_TEXT]` pages.
- `cont: true` only on the FIRST paragraph, when the page starts mid-sentence.
  Strip the `[CONT] ` marker from the text itself.
- Unicode as literal characters (`ſ`, `þͤ`, `ā`), not escapes.
