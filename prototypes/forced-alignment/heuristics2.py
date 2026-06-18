#!/usr/bin/env python
# Text-only timing via least-squares: gold word start ~ linear(cumulative text features),
# evaluated group-relative (each group = its own "clip", like the app's per-paragraph
# fraction x clipDuration). Held-out fit (even/odd words). Whole-clip vs per-paragraph.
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
assert len(W)==len(gw)
for f,g in zip(W,gw):
    assert f["w"]==g["w"]
    nph,nv,nc=feats(f["w"]); f.update(nph=nph,nv=nv,nc=nc,chars=len(f["w"]),start=g["start"])
para=0
for i,f in enumerate(W):
    if i and f["w"] in("three","four","five","six") and W[i-1]["w"]=="thirty": para+=1
    f["para"]=para; f["all"]=0
GOOD=[f for f in W if f["sent"]<=30]

F_ch=lambda f:f["chars"]; F_ph=lambda f:f["nph"]
F_sent=lambda f:1 if f["lead"]=="start" else 0
F_comma=lambda f:1 if f["lead"] in("comma","clause","dash") else 0
F_v=lambda f:f["nv"]; F_c=lambda f:f["nc"]
MODELS={"M1 chars (app baseline)":[F_ch],"M2 phonemes":[F_ph],
        "M3 phon+sentPause":[F_ph,F_sent],"M4 phon+sent+comma":[F_ph,F_sent,F_comma],
        "M5 KlattLite V/C+pauses":[F_v,F_c,F_sent,F_comma]}

def cumreset(fn,items,grp):
    out=[]; acc=0.0; last=None
    for f in items:
        if last is not None and f[grp]!=last: acc=0.0
        out.append(acc); acc+=fn(f); last=f[grp]
    return np.array(out)

def run(items,grp,label):
    gstart={}
    for f in items: gstart.setdefault(f[grp],f["start"])
    y=np.array([f["start"]-gstart[f[grp]] for f in items])
    # sentence-start positions, skipping each group's first sentence (trivially 0)
    firsts={}; groupfirst=set()
    for i,f in enumerate(items):
        key=(f[grp],f["sent"])
        if key not in firsts:
            firsts[key]=i
            if f[grp] not in [k[0] for k in list(firsts)[:-1]]: groupfirst.add(i)
    sent_idx=[i for k,i in firsts.items() if i not in groupfirst]
    idx=np.arange(len(items)); tr=idx%2==0
    print(f"\n== {label} | {len(items)} words, {len(sent_idx)} scored sentence starts ==")
    print(f"{'model':26s} {'med':>6} {'p90':>6} {'max':>6}  ok150  [coefs sec/unit]")
    for name,cols in MODELS.items():
        X=np.vstack([cumreset(c,items,grp) for c in cols]+[np.ones(len(items))]).T
        coef,_,_,_=np.linalg.lstsq(X[tr],y[tr],rcond=None)
        pred=X@coef
        e=np.array(sorted(abs(pred[i]-y[i])*1000 for i in sent_idx))
        cs=", ".join(f"{c*1000:.0f}" for c in coef[:-1])
        print(f"{name:26s} {np.median(e):5.0f}ms {np.percentile(e,90):5.0f}ms {e.max():5.0f}ms  {int((e<=150).sum())}/{len(e)}  [{cs}]")

run(GOOD,"all","WHOLE CLIP (330s mega-paragraph, stress case)")
run(GOOD,"para","PER-PARAGRAPH reset (prod's real mode, 4 paras ~80s each)")
