#!/usr/bin/env python
# Rung 3 transport (aligner side) + Rung 2 metrics, fixed:
#  - reader THREAD fills the buffer (synth streams at full speed, decoupled)
#  - BOUNDED, ADVANCING window aligner (never re-aligns finalized audio)
import sys, time, re, json, struct, threading, numpy as np, torch, torch.nn as nn, torchaudio
import torchaudio.functional as F
from num2words import num2words
torch.set_num_threads(4)
b = torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
model = torch.quantization.quantize_dynamic(b.get_model().eval(), {nn.Linear}, dtype=torch.qint8)
labels = b.get_labels(); DICT = {c: i for i, c in enumerate(labels)}; SR=16000; SR_IN=24000
GUARD=1.5; WIN=18.0  # bounded forward window (s)

REG=[(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty third")]
def norm(s):
    for p,r in REG: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," "); return re.sub(r"[^a-z' ]"," ",s).strip()
SENTS=[norm(s["text"]).split() for s in json.load(open("sentences.json"))]
def wlen(ws): return sum(max(1,len(re.sub(r"[^a-z']","",w))) for w in ws)
CUMP=[0]
for ws in SENTS: CUMP.append(CUMP[-1]+wlen(ws))
NS=len(SENTS)
def tok(words):
    toks=[]; wl=[]
    for w in words:
        ids=[DICT[c] for c in w.upper() if c in DICT] or [DICT["|"]]; wl.append(len(ids)); toks.extend(ids)
    return toks,wl
def align(a16,words):
    toks,wl=tok(words); wav=torch.from_numpy(a16).unsqueeze(0)
    with torch.inference_mode():
        em,_=model(wav); em=torch.log_softmax(em,-1)
    if em.size(1)<=len(toks)+1: raise ValueError("t>f")
    al,sc=F.forced_align(em,torch.tensor([toks],dtype=torch.int32),blank=0)
    sp=F.merge_tokens(al[0],sc[0].exp()); ratio=wav.size(1)/em.size(1); out=[]; idx=0
    for n in wl:
        s=sp[idx]; e=sp[idx+n-1]; out.append((s.start*ratio/SR,e.end*ratio/SR,sum(x.score for x in sp[idx:idx+n])/n)); idx+=n
    return out

buf=bytearray(); lock=threading.Lock(); T0=[None]; eos=[False]
def read_exact(n):
    d=b""
    while len(d)<n:
        c=sys.stdin.buffer.read(n-len(d))
        if not c: return None
        d+=c
    return d
def reader():
    while True:
        h=read_exact(4)
        if h is None: break
        (n,)=struct.unpack(">I",h)
        if n==0: break
        c=read_exact(n)
        if c is None: break
        with lock:
            if T0[0] is None: T0[0]=time.time()
            buf.extend(c)
    eos[0]=True
threading.Thread(target=reader,daemon=True).start()

nfin=0; fin_end=0.0; PH=0.060; results=[]
def bsec():
    with lock: return len(buf)/2/SR_IN
def slice24(a,bb):
    with lock: arr=np.frombuffer(bytes(buf),dtype=np.int16)[int(a*SR_IN):int(bb*SR_IN)]
    return arr.astype(np.float32)/32768.0
def run_round(final):
    global nfin,fin_end,PH
    bs=bsec()
    win_end=min(bs, fin_end+WIN)            # prefix-ANCHORED at 0 (Rung-1 quality), bounded ahead
    if not final and win_end<6.0: return 0
    # transcript prefix: sentences 0..last whose estimated end fits the window
    last=nfin
    for i in range(NS):
        if PH*CUMP[i+1]+0.45*i < win_end-GUARD: last=i
        else: break
    cand=list(range(0,last+1))
    if final and last<nfin: cand=list(range(0,min(NS,nfin+1)))
    a16=torchaudio.functional.resample(torch.from_numpy(slice24(0.0,win_end)),SR_IN,SR).numpy()
    words=[w for i in cand for w in SENTS[i]]
    while cand:
        try: wt=align(a16,words); break
        except ValueError: cand.pop(); words=[w for i in cand for w in SENTS[i]]
    if not cand: return 0
    seg_t={}; idx=0
    for i in cand:
        n=len(SENTS[i]); seg=wt[idx:idx+n]; idx+=n
        seg_t[i]=(seg[0][0], seg[-1][1], float(np.mean([x[2] for x in seg])))
    now=time.time()-T0[0]; n_done=0; i=nfin
    while i in seg_t:
        s,e,sc=seg_t[i]
        ok=(e<win_end-GUARD and sc>0.5) or (final and e<=bs+0.01)
        if not ok: break
        results.append({"k":i,"start":round(s,2),"finalized_at":round(now,2),"lead":round(s-now,2),"score":round(sc,2)})
        sys.stdout.write(f"FINAL sent {i:2d}  start={s:6.2f}s  finalized_at={now:6.2f}s  lead={s-now:+6.2f}s  score={sc:.2f}\n"); sys.stdout.flush()
        nfin=i+1; fin_end=e; n_done+=1
        if CUMP[nfin]>0: PH=fin_end/CUMP[nfin]
        i+=1
    return n_done

idle=0
while True:
    if T0[0] is None: time.sleep(0.02); continue
    done=run_round(eos[0])
    if done==0:
        if eos[0]:
            idle+=1
            if idle>3 or nfin>=NS: break
        time.sleep(0.05)
    else: idle=0

leads=[r["lead"] for r in results]; ahead=[r for r in results if r["lead"]>0]
print(f"\n=== Rung2 measured lead: {len(results)}/{NS} sentences finalized ===")
if leads:
    print(f"finalized AHEAD of playhead (lead>0): {len(ahead)}/{len(results)}")
    print(f"lead  min={min(leads):+.2f}s  median={np.median(leads):+.2f}s  max={max(leads):+.2f}s")
    print(f"the only sentences NOT ahead:", [(r['k'],r['lead']) for r in results if r['lead']<=0])
    print(f"mean align score of finalized: {np.mean([r['score'] for r in results]):.2f}")
