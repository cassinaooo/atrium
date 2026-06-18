#!/usr/bin/env python
# Verify aligner SENTENCE spans by content: cut each [start,end] slice and ASR it
# (full sentences are long enough that Gemini ASR is reliable, unlike <1s words).
# Reports word-overlap (recall) between the ASR of the slice and the expected text.
import json, subprocess, re, sys
d = json.load(open("big.16k.align.json"))
sents = d["sentences"]
FF = "/home/claude/fa-bench/bin/ffmpeg"
# sample sentences spread across the clip (indices into the sentence list)
idxs = [int(round(i * (len(sents) - 1) / 6)) for i in range(7)]
def norm(s): return re.sub(r"[^a-z' ]", " ", s.lower()).split()
man = []
for j in idxs:
    s = sents[j]
    ss = max(0, s["start"] - 0.05); dur = (s["end"] - s["start"]) + 0.1
    out = f"slices/sent{s['i']}.wav"
    subprocess.run([FF, "-y", "-loglevel", "error", "-i", "big.16k.wav",
                    "-ss", f"{ss:.3f}", "-t", f"{dur:.3f}", out], check=True)
    man.append({"i": s["i"], "wav": out, "start": s["start"], "end": s["end"], "text": s["text"]})
json.dump(man, open("slices/sent_manifest.json", "w"))
print(json.dumps([{"i": m["i"], "wav": m["wav"], "dur": round(m["end"]-m["start"],1)} for m in man]))
