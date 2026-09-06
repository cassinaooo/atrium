"""Batch forced-alignment for the pre-rendered book clips (local aligner venv).

    cd services/aligner
    PYTHONPATH=$PWD .venv/bin/python ../../scripts/troye-pipeline/align-clips.py \
        --work ~/troye-work

Reads  <work>/audio/{lang}/pNNN-K.pcm  + the manifest (speakable/translation text)
Writes <work>/audio/{lang}/pNNN-K.markers.json:
    { "sentences": [{ "i", "start", "end", "score", "cs", "ce" }],
      "audioSec": float, "quality": {...} }
`cs`/`ce` are char offsets into the paragraph text (os for enm, t for pt) so the
client can wrap sentence spans without re-running any splitter.

Sentence boundaries: simple punctuation split (periods/!?/;) — the SAME rule is
NOT needed client-side (offsets ride in this file). The pt side fails the
aligner's English-acoustic-model confidence gate by design (owner accepted
low-confidence markers); quality is recorded but not enforced here.
"""
import argparse
import json
import os
import re
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "../../services/aligner"))
from aligner.align import align_waveform  # noqa: E402
from aligner.audio import resample_to_16k  # noqa: E402

REPO = os.path.join(os.path.dirname(__file__), "../..")
SR_IN = 24000


def sentence_ranges(text: str):
    """Split on sentence punctuation (fallback: commas for long runs, then hard
    length caps) — returns [(start, end)] char ranges covering the text."""
    ranges = []
    start = 0
    for m in re.finditer(r"[.!?;]+\s+", text):
        ranges.append((start, m.end()))
        start = m.end()
    if start < len(text):
        ranges.append((start, len(text)))
    # split anything huge (> ~320 chars) at comma boundaries for a usable cursor
    out = []
    for a, b in ranges:
        seg = text[a:b]
        if len(seg) <= 320:
            out.append((a, b))
            continue
        s = a
        for m in re.finditer(r",\s+", seg):
            if m.end() + a - s >= 160:
                out.append((s, a + m.end()))
                s = a + m.end()
        if s < b:
            out.append((s, b))
    return [(a, b) for a, b in out if text[a:b].strip()]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--work", required=True)
    args = ap.parse_args()

    manifest = json.load(open(os.path.join(REPO, "content/books/historyes-of-troye.json")))
    texts = {}
    for page in manifest["pages"]:
        if page.get("blank"):
            continue
        for i, par in enumerate(page["paragraphs"]):
            pid = f"p{page['n']:03d}-{i}"
            texts[("enm", pid)] = par["os"]
            texts[("pt", pid)] = par["t"]

    todo = []
    for (lang, pid), text in sorted(texts.items()):
        pcm = os.path.join(args.work, "audio", lang, f"{pid}.pcm")
        out = os.path.join(args.work, "audio", lang, f"{pid}.markers.json")
        if os.path.exists(pcm) and not os.path.exists(out):
            todo.append((lang, pid, text, pcm, out))
    print(f"{len(todo)} clips to align", flush=True)

    for n, (lang, pid, text, pcm_path, out) in enumerate(todo, 1):
        raw = np.frombuffer(open(pcm_path, "rb").read(), dtype=np.int16)
        audio = raw.astype(np.float32) / 32768.0
        wav = resample_to_16k(torch.from_numpy(audio.copy()).unsqueeze(0), SR_IN)
        ranges = sentence_ranges(text)
        offsets = [a for a, _ in ranges]
        res = align_waveform(wav, text, offsets)
        sentences = [
            {
                "i": s["i"],
                "start": round(s["start"], 3),
                "end": round(s["end"], 3),
                "score": round(s["score"], 3),
                "cs": ranges[s["i"]][0],
                "ce": ranges[s["i"]][1],
            }
            for s in res["sentences"]
        ]
        json.dump(
            {"sentences": sentences, "audioSec": round(wav.size(1) / 16000, 3), "quality": res["quality"]},
            open(out, "w"),
        )
        q = res["quality"]
        print(
            f"[{n}/{len(todo)}] {lang}/{pid}: {len(sentences)} sents, "
            f"ok={q['ok']} mean={q['mean_score']:.2f}",
            flush=True,
        )


if __name__ == "__main__":
    main()
