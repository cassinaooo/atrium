# Troye pipeline — scanned PDF → side-by-side reading manifest

Turns the archive.org scan of Caxton's *Recuyell of the Historyes of Troye*
(1473–74) into the data behind `atriumreader.com/books/translations/historyes-of-troye`:
a diplomatic transcription + Brazilian Portuguese translation, paragraph-aligned,
with per-page scan images.

Stages (all idempotent, artifacts live OUTSIDE the repo in a work dir):

```bash
WORK=~/troye-work
mkdir -p $WORK
curl -L -o $WORK/troye.pdf "https://archive.org/download/bim_early-english-books-1475-1640_here-begynneth-the-volum_le-fvre-raoul_1475/bim_early-english-books-1475-1640_here-begynneth-the-volum_le-fvre-raoul_1475.pdf"

# 1. Split into single-page PDFs (the unit of every later stage)
node scripts/troye-pipeline/extract-pages.mjs --pdf $WORK/troye.pdf --pages 50 --out $WORK

# 2. Render page JPEGs for the "see the original" toggle (headless Chromium +
#    pdf.js — the scans are JPX/JBIG2, Node canvas stacks crash on them)
node scripts/troye-pipeline/render-images.mjs --work $WORK

# 3. Diplomatic OCR with Vertex Gemini 2.5 Pro (prompts/ocr.md + the owner's
#    human style sample). ~$0.05/page including thinking tokens.
node scripts/troye-pipeline/ocr.mjs --work $WORK

# 4. Correction pass — Claude Opus 4.8 subagents check each OCR page AGAINST
#    THE SCAN (Claude reads PDFs) and write $WORK/corrected/page-NNN.json.
#    Driven from a Claude Code session with prompts/correction.md.

# 5. Translation pass — Claude Opus 4.8 subagents translate corrected pages to
#    pt-BR and write $WORK/translated/page-NNN.json (prompts/translation.md).

# 6. Assemble the committed manifest (hard-fails on any page/paragraph drift)
node scripts/troye-pipeline/assemble.mjs --work $WORK
npx vitest run tests/unit/books.test.ts   # contract check on the result

# 7. Upload page images (bucket created by the operator; public read)
gcloud storage cp "$WORK/images/*.jpg" gs://reader-app-496702-book-page-images/historyes-of-troye/pages/
```

## Data contract

`content/books/historyes-of-troye.json` — see `src/lib/books.ts` for the
validated shape. Key points: pages are 1-based and consecutive; every non-blank
page has ≥1 paragraph; each paragraph pairs the diplomatic original (`o`) with
its translation (`t`); `cont: true` marks a paragraph continuing from the
previous page; `imageBase` + `image` locate the public page scan.

## Operator notes (GCS)

The bucket `gs://reader-app-496702-book-page-images` was created by the
operator (the `claude-vps` service account cannot create buckets). It has
public object read (`allUsers` → `roles/storage.objectViewer`) and the service
account can write objects. `gcloud storage rm` is deny-listed on the VM —
object deletion is an operator action.

## Model notes (September 2026)

- OCR: `gemini-2.5-pro` is the most powerful Gemini served to this project on
  Vertex (`gemini-3-*` 404s). A full page is ~1.3k document tokens.
- Correction/translation: Claude **Opus 4.8** subagents (the requested
  "Opus 5" does not exist; Opus 4.8 is the current Opus, Fable 5 the tier above).
- Typical Gemini OCR failure modes are listed in `prompts/correction.md` —
  they're systematic (tironian et, þ/y, ſ/f, dropped macrons), which is exactly
  why the correction pass exists.
