#!/usr/bin/env python
# Compare aligner SENTENCE starts to ground-truth acoustic pauses (audio-boundaries.mjs).
import json, sys, statistics as st

align = json.load(open(sys.argv[1]))           # big.16k.align.json
sents = align["sentences"]
pause_files = sys.argv[2:]                      # one or more pauses_*.txt

def pct(v, p):
    v = sorted(v)
    if not v: return float("nan")
    k = (len(v) - 1) * p
    f = int(k); c = min(f + 1, len(v) - 1)
    return v[f] + (v[c] - v[f]) * (k - f)

starts = [s["start"] for s in sents]
print(f"aligner sentences: {len(sents)}  | span {starts[0]:.2f}..{sents[-1]['end']:.2f}s")
for pf in pause_files:
    pauses = sorted(float(x) for x in open(pf) if x.strip())
    # skip the first sentence (clip start, no preceding pause); match starts[1:] to nearest pause
    abs_err, signed = [], []
    used = []
    for s in starts[1:]:
        d = min(pauses, key=lambda p: abs(p - s))
        abs_err.append(abs(d - s))
        signed.append(s - d)
        used.append(round(d, 2))
    ms = [e * 1000 for e in abs_err]
    within = lambda thr: sum(1 for e in ms if e <= thr)
    n = len(ms)
    print(f"\n[{pf}] {len(pauses)} pauses")
    print(f"  median |err| = {st.median(ms):6.0f} ms")
    print(f"  p90    |err| = {pct(ms,0.9):6.0f} ms")
    print(f"  max    |err| = {max(ms):6.0f} ms")
    print(f"  mean signed  = {1000*st.mean(signed):+6.0f} ms (aligner start minus pause; + = late)")
    print(f"  within 100ms = {within(100)}/{n}   within 250ms = {within(250)}/{n}   within 500ms = {within(500)}/{n}")
    print(f"  distinct pauses matched = {len(set(used))}/{n}")
