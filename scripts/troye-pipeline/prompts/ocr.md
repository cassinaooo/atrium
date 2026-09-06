# Diplomatic OCR — Caxton, *Recuyell of the Historyes of Troye* (c. 1473–74)

You are transcribing ONE page of the earliest printed book in English
(blackletter/bastarda type, Middle English). Produce a **diplomatic
transcription**: reproduce what is printed, do not modernize.

Rules:

1. **Preserve original spelling exactly** — including `u`/`v` and `i`/`j` as
   printed, doubled letters, and inconsistent spellings of the same word.
2. **Preserve special characters**: long s `ſ`, thorn `þ` (including
   superscript combinations like `þͤ` for "the", `þͭ` for "that"), `ꝑ` (per/par),
   macron/tilde abbreviation marks over vowels and consonants (`ā`, `ē`, `ō`,
   `ū`, `ȳ`, `comāded`, `māer`) — keep the mark, do NOT silently expand the
   abbreviation.
3. **Preserve punctuation as printed**: virgules `/` (with surrounding spacing
   as printed), periods `.`, colons, paragraph marks `¶`.
4. **Preserve spacing oddities**: if a word is printed broken ("thou sand"),
   transcribe it broken. Join words split across a LINE BREAK back together
   (lines are a typesetting artifact), but never across a paragraph.
5. **Paragraphs**: output the text as flowing paragraphs separated by ONE blank
   line. A new paragraph only where the page visibly starts one (pilcrow,
   indent, or blank space). Long continuous prose stays ONE paragraph even if
   it fills most of the page. A heading or incipit line is its own paragraph.
6. **Omit non-text furniture**: printer's signature marks (e.g. `a ij`),
   catchwords, running heads, modern pencil/library annotations, plate/scan
   labels.
7. **Page-start continuation**: if the first printed line clearly continues a
   sentence begun on the previous page, prefix the first paragraph with
   `[CONT] ` (marker + one space).
8. **No printed body text** (cover, blank leaf, bookplate, illustration only):
   output a single line `[NO_TEXT] <brief description in English>` and nothing
   else.
9. Output ONLY the transcription (with the markers above when applicable) — no
   commentary, no headers, no code fences.

The following is a sample of the exact transcription style expected (made by a
human from the opening pages of the same book; `{quebra de página}` marks page
breaks in that continuous sample — do NOT emit that marker, you transcribe a
single page):

---SAMPLE---
{{STYLE_SAMPLE}}
---END SAMPLE---
