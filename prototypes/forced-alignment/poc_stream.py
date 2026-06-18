# PROOF: prefix forced-alignment yields correct + STABLE per-sentence timestamps.
# Simulates streaming: align growing audio prefixes against the transcript prefix whose
# audio is safely present, compare finalized sentence starts to full-clip gold + across prefixes.
import json, re, time, numpy as np, torch, torch.nn as nn, torchaudio
import torchaudio.functional as F
import soundfile as sf
from num2words import num2words
torch.set_num_threads(4)
b=torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
model=torch.quantization.quantize_dynamic(b.get_model().eval(),{nn.Linear},dtype=torch.qint8)
labels=b.get_labels(); SR=b.sample_rate; DICT={c:i for i,c in enumerate(labels)}
REG=[(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty third")]
def norm(s):
    for p,r in REG: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," "); return re.sub(r"[^a-z' ]"," ",s).strip()

gold=json.load(open("big.16k.align.json"))
gsents={s["i"]:s for s in gold["sentences"]}
SRC=json.load(open("sentences.json"))
data,_=sf.read("big.16k.wav",dtype="float32")

def align_prefix(audio, sent_idx):
    # build words for the chosen sentence indices, in order
    words=[]; ranges=[]
    for si in sent_idx:
        w=norm(SRC[si]["text"]).split(); ranges.append((si,len(words),len(words)+len(w))); words.extend(w)
    toks=[]; wl=[]
    for w in words:
        ids=[DICT[c] for c in w.upper() if c in DICT] or [DICT["|"]]; wl.append(len(ids)); toks.extend(ids)
    wav=torch.from_numpy(audio).unsqueeze(0)
    t0=time.time()
    with torch.inference_mode():
        em,_=model(wav); em=torch.log_softmax(em,-1)
    al,sc=F.forced_align(em, torch.tensor([toks],dtype=torch.int32), blank=0)
    sp=F.merge_tokens(al[0], sc[0].exp()); dt=time.time()-t0
    ratio=wav.size(1)/em.size(1)
    starts={}; ends={}; scores={}
    idx=0; wt=[]
    for w,n in zip(words,wl):
        s=sp[idx]; e=sp[idx+n-1]; idx+=n
        wt.append((s.start*ratio/SR, e.end*ratio/SR, sum(x.score for x in sp[idx-n:idx])/n))
    for (si,a,bb) in ranges:
        starts[si]=wt[a][0]; ends[si]=wt[bb-1][1]; scores[si]=np.mean([wt[j][2] for j in range(a,bb)])
    return starts,ends,scores,dt

PREFIXES=[30,60,90,120]
GUARD=2.0
history={}  # sent -> list of (L, start)
print(f"{'prefix':>7} {'final#':>6} {'align_s':>7}  finalized sentences (start vs gold, drift ms)")
final_at={}
for L in PREFIXES:
    audio=data[:int(L*SR)]
    # choose sentences whose GOLD end is safely inside the prefix (the cut a real stream achieves)
    chosen=[si for si in range(0,31) if gsents.get(si) and gsents[si]["end"] < L-GUARD]
    if not chosen: continue
    starts,ends,scores,dt=align_prefix(audio,chosen)
    # finalize: aligned end < L-GUARD and good confidence
    finalized=[si for si in chosen if ends[si] < L-GUARD and scores[si]>0.5]
    drifts=[]
    for si in finalized:
        g=gsents[si]["start"]; drift=(starts[si]-g)*1000; drifts.append(abs(drift))
        history.setdefault(si,[]).append((L,starts[si]))
        final_at.setdefault(si,L)
    print(f"{L:6d}s {len(finalized):6d} {dt:6.1f}s   median|drift vs gold|={np.median(drifts):.0f}ms  p90={np.percentile(drifts,90):.0f}ms  max={max(drifts):.0f}ms")
# STABILITY: how much does a finalized sentence's start move across later prefixes?
moves=[]
for si,hist in history.items():
    if len(hist)>1:
        ss=[s for _,s in hist]; moves.append((max(ss)-min(ss))*1000)
print(f"\nSTABILITY across prefixes: {len(moves)} sentences seen in >=2 prefixes; "
      f"max start movement median={np.median(moves):.0f}ms p90={np.percentile(moves,90):.0f}ms max={max(moves):.0f}ms")
print(f"(movement ~0 => a finalized timestamp does NOT shift as more audio arrives)")
