# Parameter-FREE fraction model (matches the app: cumulative weight fraction x known
# group duration). Per-paragraph (prod) and whole-clip. No fitting, no cross-group transfer.
import json, re, numpy as np
import cmudict
from num2words import num2words
CMU=cmudict.dict(); VOW=set("AEIOU")
REG=[(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty third")]
def norm(s):
    for p,r in REG: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," "); return re.sub(r"[^a-z' ]"," ",s).strip()
def feats(word):
    p=CMU.get(word)
    if p:
        ph=[re.sub(r"\d","",x) for x in p[0]]; nv=sum(x[0] in VOW for x in ph); return len(ph),nv,len(ph)-nv
    L=re.sub(r"[^a-z]","",word); nv=max(1,len(re.findall(r"[aeiouy]+",L))); n=max(1,round(len(L)*0.85)); return n,nv,n-nv
A=json.load(open("big.16k.align.json")); gw=A["words"]; SRC=json.load(open("sentences.json"))
def split_clauses(text):
    t=re.sub(r"\s*[—–]\s*","\x01dash\x01",text); t=re.sub(r"\s+-\s+","\x01dash\x01",t)
    t=re.sub(r"\s*[;:]\s*","\x01clause\x01",t); t=re.sub(r"\s*,\s*","\x01comma\x01",t)
    parts=t.split("\x01"); segs=[]; lead="start"; i=0
    while i<len(parts):
        segs.append((parts[i],lead))
        if i+1<len(parts): lead=parts[i+1]
        i+=2
    return segs
W=[]
for si,s in enumerate(SRC):
    words=norm(s["text"]).split(); leads=["none"]*len(words)
    if words: leads[0]="start"
    wi=0
    for seg,lead in split_clauses(s["text"]):
        sub=norm(seg).split()
        if sub and wi<len(words): leads[wi]=lead
        wi+=len(sub)
    for w,ld in zip(words,leads): W.append({"w":w,"sent":si,"lead":ld})
for f,g in zip(W,gw):
    nph,nv,nc=feats(f["w"]); f.update(nph=nph,nv=nv,nc=nc,chars=len(f["w"]),syl=max(1,nv),start=g["start"],end=g["end"])
para=0
for i,f in enumerate(W):
    if i and f["w"] in("three","four","five","six") and W[i-1]["w"]=="thirty": para+=1
    f["para"]=para; f["all"]=0
GOOD=[f for f in W if f["sent"]<=30]
PH=sum(f["end"]-f["start"] for f in GOOD)/sum(f["nph"] for f in GOOD)
PAUSE={"start":0.45,"comma":0.22,"clause":0.30,"dash":0.18,"none":0.0}
WEIGHTS={
 "chars (app)":      lambda f: f["chars"],
 "syllables":        lambda f: f["syl"],
 "phonemes":         lambda f: f["nph"],
 "phonemes+pauses":  lambda f: f["nph"]*PH + PAUSE[f["lead"]] + (PAUSE["start"] if f["lead"]=="start" else 0),
 "KlattLite+pauses": lambda f: (1.5*f["nv"]+0.7*f["nc"])*PH + PAUSE[f["lead"]] + (PAUSE["start"] if f["lead"]=="start" else 0),
}
def evalg(grp,label):
    groups={}
    for f in GOOD: groups.setdefault(f[grp],[]).append(f)
    # scored sentence starts: skip each group's first sentence
    print(f"\n== {label} ==")
    print(f"{'weight':20s} {'med':>6} {'p90':>6} {'max':>6}  ok150  ok250")
    for wn,wf in WEIGHTS.items():
        errs=[]
        for g,items in groups.items():
            tot=sum(wf(x) for x in items) or 1
            t0=items[0]["start"]; span=items[-1]["end"]-t0
            cum=0.0; first_sent=items[0]["sent"]
            seen=set()
            for x in items:
                frac=cum/tot; cum+=wf(x)
                if x["sent"]!=first_sent and x["sent"] not in seen:
                    seen.add(x["sent"])
                    pred=t0+frac*span
                    errs.append(abs(pred-x["start"])*1000)
        e=np.array(sorted(errs))
        print(f"{wn:20s} {np.median(e):5.0f}ms {np.percentile(e,90):5.0f}ms {e.max():5.0f}ms  {int((e<=150).sum())}/{len(e)}  {int((e<=250).sum())}/{len(e)}")
evalg("para","PER-PARAGRAPH (prod's real mode; group duration known from loaded audio)")
evalg("all","WHOLE 330s CLIP (stress case)")

# ORACLE: use TRUE inter-onset intervals as weights -> isolates fraction-model structure
def oracle(grp,label):
    groups={}
    for f in GOOD:
        if f["para"]==0: continue  # drop 8-word heading
        groups.setdefault(f[grp],[]).append(f)
    errs=[]; errs_app=[]
    for g,items in groups.items():
        # oracle weight = next-onset - onset
        durs=[items[i+1]["start"]-items[i]["start"] if i+1<len(items) else items[i]["end"]-items[i]["start"] for i in range(len(items))]
        tot=sum(durs); t0=items[0]["start"]; span=items[-1]["end"]-t0
        cum=0; fs=items[0]["sent"]; seen=set()
        for x,d in zip(items,durs):
            frac=cum/tot; cum+=d
            if x["sent"]!=fs and x["sent"] not in seen:
                seen.add(x["sent"]); errs.append(abs(t0+frac*span-x["start"])*1000)
        # app chars for same set
        tc=sum(x["chars"] for x in items); cum=0; seen=set()
        for x in items:
            frac=cum/tc; cum+=x["chars"]
            if x["sent"]!=fs and x["sent"] not in seen:
                seen.add(x["sent"]); errs_app.append(abs(t0+frac*span-x["start"])*1000)
    import numpy as np
    e=np.array(sorted(errs)); a=np.array(sorted(errs_app))
    print(f"\n[{label}, heading dropped] ORACLE(true durations) median={np.median(e):.0f}ms p90={np.percentile(e,90):.0f}ms max={e.max():.0f}ms  ({len(e)} starts)")
    print(f"[{label}, heading dropped] chars(app)            median={np.median(a):.0f}ms p90={np.percentile(a,90):.0f}ms max={a.max():.0f}ms")
oracle("para","PER-PARAGRAPH")
