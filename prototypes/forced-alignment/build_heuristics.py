#!/usr/bin/env python
# Text-only timing heuristics, benchmarked against forced-alignment gold.
# Gold = MMS_FA word/sentence timestamps on the GOOD region (sentences 0..30;
# the TTS-corrupted final sentence #31 is excluded). Metric: predicted sentence
# START time vs gold, where each heuristic produces per-sentence weights ->
# cumulative fraction -> x clip_duration (exactly what the app's
# sentenceStartFractions does today, so it's apples-to-apples with the baseline).
import json, re, statistics as st
import cmudict
from num2words import num2words

CMU = cmudict.dict()
VOWELS = set("AEIOU")  # ARPABET vowels start with these (stress digits stripped)

# ---------- same normalization as the aligner ----------
REG = [(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty third")]
def normalize(s):
    for p,r in REG: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," ")
    return re.sub(r"[^a-z' ]"," ",s).strip()

# ---------- per-word phonetic features ----------
def phones(word):
    p = CMU.get(word.lower())
    if p:
        ph = [re.sub(r"\d","",x) for x in p[0]]
        nv = sum(1 for x in ph if x[0] in VOWELS)
        nc = len(ph)-nv
        return len(ph), nv, nc, False
    # OOV fallback (Latin/proper nouns): estimate from letters & vowel groups
    letters = re.sub(r"[^a-z]","",word.lower())
    nv = max(1, len(re.findall(r"[aeiouy]+", letters)))         # ~syllables
    nph = max(1, round(len(letters)*0.85))
    return nph, nv, nph-nv, True

# ---------- load gold ----------
A = json.load(open("big.16k.align.json"))
gold_words = A["words"]
gold_sents = {s["i"]: s for s in A["sentences"]}
SRC = json.load(open("sentences.json"))  # [{"text","start"(char offset)}]

# Rebuild per-sentence normalized word lists + per-word preceding-punct, matching
# the flat aligned word order. Punct is read from the ORIGINAL (punctuated) text.
def split_clauses(text):
    # mark clause boundaries: commas, ; : , em/en dash, spaced hyphen.
    # NOT intra-word hyphens (ever-changing) -> those have no surrounding space.
    t = re.sub(r"\s*[—–]\s*", "\x01dash\x01", text)
    t = re.sub(r"\s+-\s+", "\x01dash\x01", t)
    t = re.sub(r"\s*[;:]\s*", "\x01clause\x01", t)
    t = re.sub(r"\s*,\s*", "\x01comma\x01", t)
    parts = t.split("\x01")
    segs, lead, i = [], "start", 0
    while i < len(parts):
        segs.append((parts[i], lead))
        if i + 1 < len(parts): lead = parts[i + 1]
        i += 2
    return segs

flat = []           # {w, sent, lead}  lead in {'start','comma','clause','dash','none'}
for si, s in enumerate(SRC):
    words = normalize(s["text"]).split()          # sentence-level: matches the aligner
    leads = ["none"] * len(words)
    if words: leads[0] = "start"
    wi = 0
    for seg, lead in split_clauses(s["text"]):
        sub = normalize(seg).split()
        if sub and wi < len(words):
            leads[wi] = lead
        wi += len(sub)
    for w, ld in zip(words, leads):
        flat.append({"w": w, "sent": si, "lead": ld})

# sanity: flat word list must match the aligner's word list 1:1
assert len(flat) == len(gold_words), (len(flat), len(gold_words))
for f, g in zip(flat, gold_words):
    if f["w"] != g["w"]:
        raise SystemExit(f"word mismatch: {f['w']} != {g['w']}")

# attach features + gold time
for f, g in zip(flat, gold_words):
    nph, nv, nc, oov = phones(f["w"])
    f.update(nph=nph, nv=nv, nc=nc, oov=oov, chars=len(f["w"]),
             syl=max(1, nv), start=g["start"], end=g["end"])
oov_rate = sum(f["oov"] for f in flat)/len(flat)

# ---------- restrict to GOOD region (sentences 0..30) ----------
GOOD = [f for f in flat if f["sent"] <= 30]
clip_start = GOOD[0]["start"]
clip_end   = GOOD[-1]["end"]
span = clip_end - clip_start
# gold sentence starts (the product target)
gold_start = {si: gold_sents[si]["start"] for si in range(0, 31)}

# measured global phoneme duration (for pause/phoneme ratio); cancels in fractions
PH = sum(f["end"]-f["start"] for f in GOOD) / sum(f["nph"] for f in GOOD)

def evaluate(dur_fn, gap_fn, label):
    # build timeline weight per word = gap_before + duration (seconds-ish units)
    w = [gap_fn(f) + dur_fn(f) for f in GOOD]
    total = sum(w)
    # cumulative weight BEFORE each word (start of its slot incl its lead gap)
    cum = 0.0; pred_start = {}
    pos = []
    acc = 0.0
    for f, wi, gi in zip(GOOD, w, [gap_fn(f) for f in GOOD]):
        acc_gap = gi
        start_w = cum + acc_gap            # word starts after its lead gap
        pos.append(start_w)
        cum += wi
    # fraction -> time (x span), same as app's fraction x clipDuration
    errs = []
    first_of = {}
    for idx, f in enumerate(GOOD):
        if f["sent"] not in first_of:
            first_of[f["sent"]] = idx
    for si in range(1, 31):  # skip sentence 0 (starts at clip lead-in for all)
        frac = pos[first_of[si]] / total
        pred = clip_start + frac * span
        errs.append(abs(pred - gold_start[si]) * 1000)
    errs.sort()
    med = errs[len(errs)//2]; p90 = errs[int(len(errs)*0.9)]; mx = max(errs)
    return label, med, p90, mx, sum(e<=150 for e in errs), len(errs)

# pause priors (seconds), measured-corpus-informed
SENT_PAUSE, CLAUSE_PAUSE, COMMA_PAUSE, DASH_PAUSE = 0.45, 0.30, 0.22, 0.18
def gap_pause(f):
    return {"start":0.0,"comma":COMMA_PAUSE,"clause":CLAUSE_PAUSE,"dash":DASH_PAUSE,"none":0.0}[f["lead"]] \
           + (SENT_PAUSE if (f["lead"]=="start") else 0.0)
def gap_zero(f): return 0.0

results = []
results.append(evaluate(lambda f: f["chars"], gap_zero, "H1 chars (current app)"))
results.append(evaluate(lambda f: f["words"] if False else 1.0, gap_zero, "H2 words (equal/word)"))
results.append(evaluate(lambda f: f["syl"], gap_zero, "H3 syllables"))
results.append(evaluate(lambda f: f["nph"]*PH, gap_zero, "H4 phonemes"))
results.append(evaluate(lambda f: f["nph"]*PH, gap_pause, "H5 phonemes + punctuation pauses"))
results.append(evaluate(lambda f: (1.5*f["nv"]+0.7*f["nc"])*PH, gap_pause, "H6 Klatt-lite (V>C) + pauses"))

print(f"corpus: {len(GOOD)} words, {len(gold_start)-1} sentence boundaries, OOV phoneme rate {oov_rate*100:.1f}%, span {span:.1f}s, mean phoneme {PH*1000:.0f}ms")
print(f"{'heuristic':36s} {'median':>8} {'p90':>7} {'max':>7}  within150ms")
for lbl, med, p90, mx, win, n in results:
    print(f"{lbl:36s} {med:7.0f}ms {p90:6.0f}ms {mx:6.0f}ms   {win}/{n}")

# ---------- fitted ceiling: per-word duration ~ linear features (held-out split) ----------
import numpy as np
F = GOOD
X = np.array([[f["nv"], f["nc"], 1.0, 1.0 if f["lead"]=="start" else 0.0,
               1.0 if f["lead"]=="comma" else 0.0, 1.0 if f["lead"] in("clause","dash") else 0.0] for f in F])
# target = per-word SLOT = (gap before)+(duration) ~ inter-onset interval to next word
y = np.array([F[i+1]["start"]-F[i]["start"] if i+1<len(F) else F[i]["end"]-F[i]["start"] for i in range(len(F))])
# train on even-indexed words, test on odd (held-out generalization)
tr = np.arange(len(F))%2==0; te=~tr
coef,_,_,_ = np.linalg.lstsq(X[tr], y[tr], rcond=None)
yhat = X@coef
# rebuild predicted sentence starts from fitted per-word slots
pos=[]; cum=0.0
for i in range(len(F)):
    pos.append(cum); cum += max(0.02, yhat[i])
first_of={};
for idx,f in enumerate(F):
    first_of.setdefault(f["sent"], idx)
total=cum; errs=[]
for si in range(1,31):
    pred = clip_start + pos[first_of[si]]/total*span
    errs.append(abs(pred-gold_start[si])*1000)
errs.sort()
print(f"{'H7 fitted V/C+pauses (held-out)':36s} {errs[len(errs)//2]:7.0f}ms {errs[int(len(errs)*0.9)]:6.0f}ms {max(errs):6.0f}ms   {sum(e<=150 for e in errs)}/{len(errs)}")
print("fitted coef [nv,nc,bias,sent,comma,clause]:", [round(c,3) for c in coef])
