#!/usr/bin/env python3
"""Split a large Markdown document into passage-sized chunk files.

Purely local: reads one file, writes chunk files + manifest.json to --out-dir.
No network access and no credentials — uploading is a separate step (see
SKILL.md), so the document body never has to enter the agent's context.

Splits at chapter/part boundaries (top-level `#`/`##` headings). Any section
longer than EITHER cap — paragraph count or character count — is further
split at paragraph boundaries so no single passage exceeds what the app is
known to handle.

Usage:
    python split_markdown.py BOOK.md [--out-dir DIR] [--max-paragraphs N] [--max-chars N]

Prints ONLY titles and counts. Do not read the chunk files back into context.
"""

import argparse
import json
import re
import sys
from pathlib import Path

# Dual caps, calibrated against the largest passage proven to work in the app:
# a 534-paragraph / ~267k-char encyclical opened and played fine (2026-07).
# 500 paragraphs and 260,000 chars (rounded down to the nearest 10k) keep
# every generated passage inside that known-working envelope.
DEFAULT_MAX_PARAGRAPHS = 500
DEFAULT_MAX_CHARS = 260000

HEADING_RE = re.compile(r"^(#{1,2})\s+(.+?)\s*$", re.MULTILINE)


def split_paragraphs(text):
    """Blank-line-delimited paragraphs, whitespace-trimmed, empties dropped."""
    return [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]


def sections(text):
    """Yield (title, body) per top-level heading; preamble gets title None."""
    matches = list(HEADING_RE.finditer(text))
    if not matches:
        yield None, text
        return
    if matches[0].start() > 0:
        preamble = text[: matches[0].start()]
        if preamble.strip():
            yield None, preamble
    for i, m in enumerate(matches):
        end = matches[i + 1].start() if i + 1 < len(matches) else len(text)
        yield m.group(2), text[m.start():end]


def chunk_section(title, body, max_paras, max_chars):
    """Split one section into chunks under BOTH caps, numbering continuations.

    Greedy packing: a chunk closes when adding the next paragraph would push it
    over either cap. A single paragraph larger than max_chars becomes its own
    chunk (paragraphs are never split mid-text).
    """
    paras = split_paragraphs(body)
    if not paras:
        return
    chunks = []
    current = []
    size = 0
    for p in paras:
        # +2 for the blank-line separator joined between paragraphs.
        added = len(p) + (2 if current else 0)
        if current and (len(current) >= max_paras or size + added > max_chars):
            chunks.append(current)
            current, size = [], 0
            added = len(p)
        current.append(p)
        size += added
    if current:
        chunks.append(current)
    for n, part in enumerate(chunks):
        part_title = title
        if part_title and n > 0:
            part_title = "%s (part %d)" % (title, n + 1)
        yield part_title, "\n\n".join(part)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("input", help="Markdown (or plain text) file to split")
    ap.add_argument("--out-dir", default="atrium-import", help="Output directory")
    ap.add_argument(
        "--max-paragraphs",
        type=int,
        default=DEFAULT_MAX_PARAGRAPHS,
        help="Paragraph cap per passage (default %d)" % DEFAULT_MAX_PARAGRAPHS,
    )
    ap.add_argument(
        "--max-chars",
        type=int,
        default=DEFAULT_MAX_CHARS,
        help="Character cap per passage (default %d)" % DEFAULT_MAX_CHARS,
    )
    args = ap.parse_args()

    src = Path(args.input)
    if not src.is_file():
        print("error: %s not found" % src, file=sys.stderr)
        return 1
    text = src.read_text(encoding="utf-8", errors="replace")
    if not text.strip():
        print("error: %s is empty" % src, file=sys.stderr)
        return 1

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)

    manifest = []
    index = 0
    for sec_title, sec_body in sections(text):
        for title, chunk in chunk_section(
            sec_title, sec_body, args.max_paragraphs, args.max_chars
        ):
            index += 1
            name = "chunk_%03d.md" % index
            (out / name).write_text(chunk, encoding="utf-8")
            manifest.append(
                {
                    "file": name,
                    "title": title or "%s %d" % (src.stem, index),
                    "paragraphs": len(split_paragraphs(chunk)),
                }
            )

    (out / "manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )

    # Titles and counts only — the bodies stay on disk.
    print("Wrote %d passages to %s/" % (len(manifest), out))
    for entry in manifest:
        print("  %-14s %3d paragraphs  %s" % (entry["file"], entry["paragraphs"], entry["title"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
