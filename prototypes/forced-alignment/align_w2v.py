#!/usr/bin/env python
# Forced alignment with the MIT-licensed English wav2vec2 (WAV2VEC2_ASR_BASE_960H)
# + torchaudio.functional.forced_align — the commercial-safe alternative to MMS_FA.
import sys, time, json, re, resource
import torch, torchaudio
import torchaudio.functional as F
from num2words import num2words
torch.set_num_threads(4)

REGNAL = [(r"\bJohn Paul II\b","John Paul the second"),(r"\bPaul VI\b","Paul the sixth"),(r"\bJohn XXIII\b","John the twenty three")]
def normalize(s):
    for p,r in REGNAL: s=re.sub(p,r,s)
    s=re.sub(r"\b\d+\b",lambda m:num2words(int(m.group())),s)
    s=s.lower().replace("’","'").replace("-"," ")
    s=re.sub(r"[^a-z' ]"," ",s); return re.sub(r"\s+"," ",s).strip()

t=time.time()
bundle=torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
model=bundle.get_model(); labels=bundle.get_labels(); SR=bundle.sample_rate
DICT={c:i for i,c in enumerate(labels)}
load_sec=time.time()-t

clip=sys.argv[1]; sents=json.load(open(sys.argv[2]))
words=[]
for st in sents:
    words.extend(normalize(st["text"]).split())
# flat letter tokens + per-word lengths
tokens=[]; wlens=[]
for w in words:
    ids=[DICT[c] for c in w.upper() if c in DICT]
    if not ids: ids=[DICT["|"]]
    wlens.append(len(ids)); tokens.extend(ids)

import soundfile as sf
data,sr=sf.read(clip,dtype="float32")
if data.ndim>1: data=data.mean(axis=1)
wav=torch.from_numpy(data).unsqueeze(0); audio_sec=wav.size(1)/sr

t=time.time()
with torch.inference_mode():
    emission,_=model(wav)
    emission=torch.log_softmax(emission,dim=-1)
emit_sec=time.time()-t
t=time.time()
aligned,scores=F.forced_align(emission, torch.tensor([tokens],dtype=torch.int32), blank=0)
spans=F.merge_tokens(aligned[0], scores[0].exp())
align_sec=time.time()-t
assert len(spans)==len(tokens), (len(spans),len(tokens))

ratio=wav.size(1)/emission.size(1)
def sec(fr): return fr*ratio/SR
idx=0; word_times=[]
for w,n in zip(words,wlens):
    sp=spans[idx:idx+n]; idx+=n
    word_times.append({"w":w,"start":round(sec(sp[0].start),3),"end":round(sec(sp[-1].end),3),
                       "score":round(sum(s.score for s in sp)/len(sp),3)})
proc=emit_sec+align_sec
print(json.dumps({"clip":clip,"model":"WAV2VEC2_ASR_BASE_960H(MIT)","audio_sec":round(audio_sec,2),
  "n_words":len(words),"load_sec":round(load_sec,2),"emit_sec":round(emit_sec,2),"align_sec":round(align_sec,2),
  "rtf":round(audio_sec/proc,1),"params_M":round(sum(p.numel() for p in model.parameters())/1e6,1),
  "peak_ram_mb":round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,1)}))
json.dump(word_times, open(clip.rsplit(".",1)[0]+".w2v.json","w"))
