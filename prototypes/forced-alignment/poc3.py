#!/usr/bin/env python
# PROOF (option 3): online CTC Viterbi forced-alignment with FIXED-LAG commit.
# Stream emission frames; commit a token's time once the backtrace from the current
# frontier is stable L frames back. Prove: committed times == offline forced_align,
# find the minimal lag L for exactness, show per-frame work is O(states) (const in T).
import json, re, time, numpy as np, torch, torch.nn as nn, torchaudio
import torchaudio.functional as F
from num2words import num2words
torch.set_num_threads(4)
b=torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
model=torch.quantization.quantize_dynamic(b.get_model().eval(),{nn.Linear},dtype=torch.qint8)
labels=b.get_labels(); DICT={c:i for i,c in enumerate(labels)}; SR=16000; BLANK=0
REG=[(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty third")]
def norm(s):
    for p,r in REG: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," "); return re.sub(r"[^a-z' ]"," ",s).strip()

PREFIX=150.0
gold=json.load(open("big.16k.align.json")); gw=gold["words"]
import soundfile as sf
data,_=sf.read("big.16k.wav",dtype="float32"); wav=torch.from_numpy(data[:int(PREFIX*SR)]).unsqueeze(0)
# words whose offline end < prefix -> the target transcript present in the audio
words=[w for w in gw if w["end"]<PREFIX-1.0]
tok=[]; wspan=[]   # token ids + per-word (start,end) token index
for w in words:
    ids=[DICT[c] for c in w["w"].upper() if c in DICT] or [DICT["|"]]
    wspan.append((len(tok),len(tok)+len(ids))); tok.extend(ids)
U=len(tok)
print(f"prefix {PREFIX}s  words={len(words)}  target tokens U={U}")

# emission (one forward pass; option-2 would chunk+cache this — here we prove the DP/commit)
t0=time.time()
with torch.inference_mode():
    em,_=model(wav); E=torch.log_softmax(em,-1)[0].numpy()
T,C=E.shape; ratio=wav.size(1)/T
print(f"emission frames T={T}  ({time.time()-t0:.1f}s)  ratio={ratio:.1f} ({ratio/SR*1000:.0f}ms/frame)")

# extended CTC states: l' = [blank, t0, blank, t1, ..., blank]  size S=2U+1
S=2*U+1
lab=np.zeros(S,dtype=np.int64); lab[1::2]=tok           # label per state
# skip-from-(s-2) allowed only for odd s with differing tokens
skip_ok=np.zeros(S,dtype=bool)
for s in range(2,S):
    if s%2==1 and tok[(s-1)//2]!=tok[(s-3)//2]: skip_ok[s]=True

NEG=-1e30
dp=np.full(S,NEG); bp=np.zeros((T,S),dtype=np.int8)     # bp: 0=stay,1=from s-1,2=skip s-2
frontier=np.zeros(T,dtype=np.int64)                      # best state per frame (stored online)
dp[0]=E[0,BLANK];
if S>1: dp[1]=E[0,tok[0]]
frontier[0]=int(np.argmax(dp))
t0=time.time()
for t in range(1,T):
    a=dp                                   # stay s
    bcand=np.concatenate(([NEG],dp[:-1]))  # from s-1
    ccand=np.concatenate(([NEG,NEG],dp[:-2])); ccand=np.where(skip_ok,ccand,NEG)  # skip s-2
    stack=np.vstack([a,bcand,ccand]); choice=np.argmax(stack,0); best=stack[choice,np.arange(S)]
    bp[t]=choice.astype(np.int8); dp=best+E[t,lab]; frontier[t]=int(np.argmax(dp))
viterbi_s=(time.time()-t0)
print(f"online Viterbi DP over {T} frames: {viterbi_s:.2f}s  ({viterbi_s/T*1e6:.1f}us/frame, O(S) per frame)")

def backtrace_from(t_end, s_end):
    path=np.empty(t_end+1,dtype=np.int64); s=int(s_end)
    for t in range(t_end,-1,-1):
        path[t]=s
        if t>0: s=s-int(bp[t][s])
    return path
def token_bounds(path):  # token u -> (first,last) frame where path==2u+1
    bounds={}
    for t,s in enumerate(path):
        if s%2==1:
            u=(s-1)//2; b=bounds.get(u); bounds[u]=(b[0] if b else t, t)
    return bounds

# FINAL offline-equivalent backtrace (from best terminal state)
s_fin=S-1 if dp[S-1]>=dp[S-2] else S-2
final_path=backtrace_from(T-1,s_fin); final_b=token_bounds(final_path)

# validate my final backtrace against the offline gold word starts
def words_from_bounds(bnds):
    out=[]
    for wi,(a,bb) in enumerate(wspan):
        fr=[bnds[u] for u in range(a,bb) if u in bnds]
        if fr: out.append((fr[0][0]*ratio/SR, fr[-1][1]*ratio/SR))
        else: out.append(None)
    return out
final_w=words_from_bounds(final_b)
dvg=[abs(final_w[i][0]-words[i]["start"])*1000 for i in range(len(words)) if final_w[i]]
print(f"\nVALIDATE my Viterbi vs offline gold word starts: median={np.median(dvg):.0f}ms p90={np.percentile(dvg,90):.0f}ms max={max(dvg):.0f}ms")

# ONLINE FIXED-LAG COMMIT: at each frame t, backtrace from the FRONTIER argmax_s dp_t,
# commit token bounds that end <= t-L; check they equal the final alignment.
# FIXED-LAG COMMIT: for token u (final end fe), commit it at frame t=fe+L by backtracing
# from the stored frontier(t); compare its committed end to the offline end. Mismatch => the
# commit at lag L disagreed with the final answer.
print("\nFIXED-LAG COMMIT: does committing at lag L reproduce the offline alignment?")
for L in [3,5,10,20,40,80]:
    mism=0; worst=0
    for u,(fa,fe) in final_b.items():
        t=min(T-1, fe+L)
        path=backtrace_from(t, frontier[t]); bnds=token_bounds(path)
        if u in bnds:
            d=abs(bnds[u][1]-fe)
            if d>1: mism+=1; worst=max(worst,d)
        else:
            mism+=1
    print(f"  L={L:2d} frames ({L*ratio/SR*1000:4.0f}ms lag): mismatches vs offline (>20ms)={mism}/{U}"
          + (f"  worst={worst*ratio/SR*1000:.0f}ms" if worst else ""))
print("\n(mismatches->0 as L grows => fixed-lag online commit == offline forced alignment; "
      "DP is O(S)/frame + O(L) backtrace, O(L) memory if committed columns are discarded)")
