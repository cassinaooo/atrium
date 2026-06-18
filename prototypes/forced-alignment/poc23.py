#!/usr/bin/env python
# PROOF (option 2 + 3): CHUNKED/STREAMING emission feeding the Viterbi aligner.
# Emit the wav2vec2 forward in OVERLAPPING chunks (keep middle frames only), as audio
# would arrive; check the alignment still matches the offline full-pass alignment.
import json, re, time, numpy as np, torch, torch.nn as nn, torchaudio
from num2words import num2words
import soundfile as sf
torch.set_num_threads(4)
b=torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
model=torch.quantization.quantize_dynamic(b.get_model().eval(),{nn.Linear},dtype=torch.qint8)
labels=b.get_labels(); DICT={c:i for i,c in enumerate(labels)}; SR=16000; BLANK=0; FR=320  # samples/frame (20ms)
REG=[(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty third")]
def norm(s):
    for p,r in REG: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," "); return re.sub(r"[^a-z' ]"," ",s).strip()
PREFIX=100.0
gold=json.load(open("big.16k.align.json")); gw=gold["words"]
data,_=sf.read("big.16k.wav",dtype="float32"); audio=data[:int(PREFIX*SR)]
words=[w for w in gw if w["end"]<PREFIX-1.0]
tok=[]; wspan=[]
for w in words:
    ids=[DICT[c] for c in w["w"].upper() if c in DICT] or [DICT["|"]]
    wspan.append((len(tok),len(tok)+len(ids))); tok.extend(ids)
U=len(tok)

def emit_full(a):
    with torch.inference_mode():
        em,_=model(torch.from_numpy(a).unsqueeze(0)); return torch.log_softmax(em,-1)[0].numpy()
def emit_chunked(a, T_total, chunk_fr, ctx_fr):
    # FRAME-ALIGNED windows: keep global frames [gs:ge] exactly (tiles to T_total).
    rows=[]; n=len(a); cost=0.0; nch=0; g=0
    while g<T_total:
        gs=g; ge=min(T_total, g+chunk_fr)
        ws=max(0,(gs-ctx_fr)*FR); we=min(n,(ge+ctx_fr)*FR)
        seg=a[ws:we]; t0=time.time()
        with torch.inference_mode():
            em,_=model(torch.from_numpy(seg).unsqueeze(0)); E=torch.log_softmax(em,-1)[0].numpy()
        cost+=time.time()-t0; nch+=1
        left=gs-ws//FR                       # left-context frames actually present
        keep=E[left:left+(ge-gs)]
        rows.append(keep); g=ge
    return np.concatenate(rows,0), cost, nch

def viterbi_words(E):
    T,C=E.shape; S=2*U+1; lab=np.zeros(S,dtype=np.int64); lab[1::2]=tok
    skip=np.zeros(S,bool)
    for s in range(2,S):
        if s%2==1 and tok[(s-1)//2]!=tok[(s-3)//2]: skip[s]=True
    NEG=-1e30; dp=np.full(S,NEG); bp=np.zeros((T,S),np.int8); dp[0]=E[0,BLANK]
    if S>1: dp[1]=E[0,tok[0]]
    for t in range(1,T):
        bc=np.concatenate(([NEG],dp[:-1])); cc=np.concatenate(([NEG,NEG],dp[:-2])); cc=np.where(skip,cc,NEG)
        st=np.vstack([dp,bc,cc]); ch=np.argmax(st,0); dp=st[ch,np.arange(S)]+E[t,lab]; bp[t]=ch.astype(np.int8)
    s=S-1 if dp[S-1]>=dp[S-2] else S-2; path=np.empty(T,np.int64)
    for t in range(T-1,-1,-1):
        path[t]=s
        if t>0: s=s-int(bp[t][s])
    bnds={}
    for t,st_ in enumerate(path):
        if st_%2==1:
            u=(st_-1)//2; pr=bnds.get(u); bnds[u]=(pr[0] if pr else t,t)
    out=[]
    for a_,b_ in wspan:
        fr=[bnds[u] for u in range(a_,b_) if u in bnds]
        out.append(fr[0][0]*0.02 if fr else None)
    return out

def err_vs_gold(starts):
    e=[abs(starts[i]-words[i]["start"])*1000 for i in range(len(words)) if starts[i] is not None]
    return np.median(e),np.percentile(e,90),max(e),sum(1 for x in e if x>50)

print(f"prefix {PREFIX}s  words={len(words)}  tokens U={U}")
t0=time.time(); Ef=emit_full(audio); print(f"FULL emission: {time.time()-t0:.1f}s, T={Ef.shape[0]}")
sf_=viterbi_words(Ef); m=err_vs_gold(sf_)
print(f"  full-pass align vs gold: median={m[0]:.0f}ms p90={m[1]:.0f}ms max={m[2]:.0f}ms  >50ms:{m[3]}")
Tt=Ef.shape[0]
print(f"\nCHUNKED emission (chunk=15s=750 frames, frame-aligned), sweep context overlap:")
for ctxf in [0,5,15,25]:
    Ec,cost,nch=emit_chunked(audio,Tt,750,ctxf)
    sc=viterbi_words(Ec); m=err_vs_gold(sc)
    print(f"  ctx={ctxf*20:4d}ms  {nch} chunks, emit {cost:.1f}s, T={Ec.shape[0]}  ->  vs gold: median={m[0]:.0f}ms p90={m[1]:.0f}ms max={m[2]:.0f}ms  >50ms:{m[3]}")
print("\n(median/max collapsing to the full-pass numbers as ctx grows => chunked/streaming emission")
print(" preserves alignment; combined with the L=10 online commit => full O(N) streaming aligner)")
