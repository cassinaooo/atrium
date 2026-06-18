import time, torch, torchaudio
t0=time.time()
bundle = torchaudio.pipelines.MMS_FA
model = bundle.get_model()       # downloads weights on first use
tokenizer = bundle.get_tokenizer()
aligner = bundle.get_aligner()
print("MMS_FA loaded in %.1fs" % (time.time()-t0))
print("sample_rate", bundle.sample_rate)
# model size on disk
import os, glob
cache = os.path.expanduser("~/.cache/torch/hub")
tot=0
for f in glob.glob(cache+"/**/*", recursive=True):
    if os.path.isfile(f): tot+=os.path.getsize(f)
print("torch hub cache bytes:", tot)
nparams = sum(p.numel() for p in model.parameters())
print("model params:", nparams, "(%.1fM)"%(nparams/1e6))
