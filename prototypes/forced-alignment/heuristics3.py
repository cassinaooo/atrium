import json, re, numpy as np
import cmudict
from num2words import num2words
from scipy.optimize import nnls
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
    nph,nv,nc=feats(f["w"]); f.update(nph=nph,nv=nv,nc=nc,chars=len(f["w"]),start=g["start"])
para=0
for i,f in enumerate(W):
    if i and f["w"] in("three","four","five","six") and W[i-1]["w"]=="thirty": para+=1
    f["para"]=para
GOOD=[f for f in W if f["sent"]<=30]
F_ch=lambda f:f["chars"]; F_ph=lambda f:f["nph"]
F_sent=lambda f:1.0 if f["lead"]=="start" else 0.0
F_comma=lambda f:1.0 if f["lead"] in("comma","clause","dash") else 0.0
F_v=lambda f:f["nv"]; F_c=lambda f:f["nc"]
MODELS={"M1 chars (app)":[F_ch],"M2 phonemes":[F_ph],"M4 phon+sent+comma":[F_ph,F_sent,F_comma],
        "M5 KlattLite V/C+pauses":[F_v,F_c,F_sent,F_comma]}
def cumreset(fn,items):
    out=[]; acc=0.0; last=None
    for f in items:
        if last is not None and f["para"]!=last: acc=0.0
        out.append(acc); acc+=fn(f); last=f["para"]
    return np.array(out)
# group-relative gold time per paragraph
gstart={}
for f in GOOD: gstart.setdefault(f["para"],f["start"])
y=np.array([f["start"]-gstart[f["para"]] for f in GOOD])
paras=sorted(set(f["para"] for f in GOOD))
# scored sentence starts (skip each para's first sentence)
firsts={}; 
for i,f in enumerate(GOOD): firsts.setdefault((f["para"],f["sent"]),i)
parafirst={p:min(i for (pp,_),i in firsts.items() if pp==p) for p in paras}
sent_idx=[i for (p,_),i in firsts.items() if i!=parafirst[p]]
print(f"PER-PARAGRAPH, NNLS coefs, LEAVE-ONE-PARAGRAPH-OUT | {len(GOOD)} words, {len(sent_idx)} scored sentence starts, {len(paras)} paras")
print(f"{'model':26s} {'med':>6} {'p90':>6} {'max':>6}  ok150  ok300")
P=np.array([f["para"] for f in GOOD])
for name,cols in MODELS.items():
    Xcols=[cumreset(c,GOOD) for c in cols]
    errs=[]
    for tp in paras:  # test paragraph
        tr=P!=tp; te=P==tp
        # design with per-paragraph intercept absorbed by group-relative y (bias col)
        X=np.vstack(Xcols+[np.ones(len(GOOD))]).T
        coef,_=nnls(X[tr],y[tr]-y[tr].min()*0)  # nnls needs y>=0; y is group-relative>=0
        pred=X@coef
        for i in sent_idx:
            if te[i]: errs.append(abs(pred[i]-y[i])*1000)
    e=np.array(sorted(errs))
    print(f"{name:26s} {np.median(e):5.0f}ms {np.percentile(e,90):5.0f}ms {e.max():5.0f}ms  {int((e<=150).sum())}/{len(e)}  {int((e<=300).sum())}/{len(e)}")
# correlation sanity: how linear is cumulative phonemes vs time, per paragraph?
for p in paras:
    items=[f for f in GOOD if f["para"]==p]
    cph=np.cumsum([f["nph"] for f in items]); t=np.array([f["start"] for f in items])
    r=np.corrcoef(cph,t)[0,1]
    print(f"  para{p}: {len(items)} words, dur {t[-1]-t[0]:.0f}s, corr(cumPhonemes,time)={r:.4f}")
