#!/usr/bin/env python
# Word spot-check: pick ~10 content words spread across the clip, cut each
# aligned [start,end] slice (small pad), and print the ffmpeg cut commands +
# expected word. A companion bash runs Gemini ASR on each slice.
import json, subprocess, os
d = json.load(open("big.16k.align.json"))
words = d["words"]
# candidate content words: length>=5, spread evenly across the timeline
cand = [w for w in words if len(w["w"]) >= 5]
N = 10
picks = [cand[round(i * (len(cand) - 1) / (N - 1))] for i in range(N)]
FF = "/home/claude/fa-bench/bin/ffmpeg"
os.makedirs("slices", exist_ok=True)
man = []
for k, w in enumerate(picks):
    pad = 0.03
    ss = max(0, w["start"] - pad)
    dur = (w["end"] - w["start"]) + 2 * pad
    out = f"slices/w{k:02d}.wav"
    subprocess.run([FF, "-y", "-loglevel", "error", "-i", "big.16k.wav",
                    "-ss", f"{ss:.3f}", "-t", f"{dur:.3f}", out], check=True)
    man.append({"k": k, "word": w["w"], "start": w["start"], "end": w["end"],
                "dur": round(w["end"] - w["start"], 2), "score": w["score"], "wav": out})
json.dump(man, open("slices/manifest.json", "w"), indent=2)
for m in man:
    print(f"w{m['k']:02d}  {m['start']:7.2f}-{m['end']:6.2f}s  dur={m['dur']:.2f}  score={m['score']:.2f}  expect='{m['word']}'")
