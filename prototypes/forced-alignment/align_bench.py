#!/usr/bin/env python
# Forced-align known transcript -> audio with torchaudio MMS_FA (CPU).
# Outputs per-word + per-sentence timestamps, latency/RTF, peak RAM.
import sys, time, json, re, resource
import torch, torchaudio
from num2words import num2words

torch.set_num_threads(int(sys.argv[3]) if len(sys.argv) > 3 else 4)

# ---- transcript normalization to the MMS_FA vocab (a-z + apostrophe) ----
REGNAL = [
    (r"\bJohn Paul II\b", "John Paul the second"),
    (r"\bPaul VI\b", "Paul the sixth"),
    (r"\bJohn XXIII\b", "John the twenty third"),
]
def normalize(s: str) -> str:
    for pat, rep in REGNAL:
        s = re.sub(pat, rep, s)
    s = re.sub(r"\b\d+\b", lambda m: num2words(int(m.group())), s)  # 33 -> thirty-three
    s = s.lower().replace("’", "'")          # curly apostrophe -> '
    s = s.replace("-", " ")                        # thirty-three -> two words
    s = re.sub(r"[^a-z' ]+", " ", s)               # drop everything else
    return re.sub(r"\s+", " ", s).strip()

# ---- load model (weights cached on disk; this is warm-disk load time) ----
t = time.time()
bundle = torchaudio.pipelines.MMS_FA
model = bundle.get_model()
tokenizer = bundle.get_tokenizer()
aligner = bundle.get_aligner()
SR = bundle.sample_rate
load_sec = time.time() - t

clip_wav = sys.argv[1]
sentences = json.load(open(sys.argv[2]))            # [{"text": "..."}] full-text sentences
sent_texts = [s["text"] for s in sentences]

# Build the flat normalized word list, recording each sentence's word-index range.
words, sent_ranges = [], []
for st in sent_texts:
    norm = normalize(st)
    w = norm.split()
    sent_ranges.append((len(words), len(words) + len(w)))
    words.extend(w)
assert words, "empty transcript"

# ---- load audio (already 16k mono wav) ----
import soundfile as sf
data, sr = sf.read(clip_wav, dtype="float32")
if data.ndim > 1:
    data = data.mean(axis=1)
wav = torch.from_numpy(data).unsqueeze(0)
assert sr == SR, f"expected {SR}, got {sr}"
audio_sec = wav.size(1) / sr

# ---- emission + forced align (timed separately from load) ----
t = time.time()
with torch.inference_mode():
    emission, _ = model(wav)
emit_sec = time.time() - t

t = time.time()
token_spans = aligner(emission[0], tokenizer(words))
align_sec = time.time() - t

num_frames = emission.size(1)
ratio = wav.size(1) / num_frames
def sec(frame):  # frame index -> seconds
    return frame * ratio / SR

word_times = []
for w, spans in zip(words, token_spans):
    word_times.append({
        "w": w,
        "start": round(sec(spans[0].start), 3),
        "end": round(sec(spans[-1].end), 3),
        "score": round(sum(s.score for s in spans) / len(spans), 3),
    })

# fold words -> sentences using the SAME boundaries as the source text
sent_times = []
for i, (a, b) in enumerate(sent_ranges):
    if a == b:
        continue
    sent_times.append({
        "i": i,
        "start": word_times[a]["start"],
        "end": word_times[b - 1]["end"],
        "text": sent_texts[i],
    })

# monotonicity check
mono_breaks = sum(
    1 for j in range(1, len(word_times)) if word_times[j]["start"] < word_times[j - 1]["start"] - 1e-6
)

proc_sec = emit_sec + align_sec
out = {
    "clip": clip_wav,
    "audio_sec": round(audio_sec, 2),
    "n_words": len(words),
    "n_sentences": len(sent_times),
    "load_sec": round(load_sec, 2),
    "emit_sec": round(emit_sec, 2),
    "align_sec": round(align_sec, 2),
    "proc_sec": round(proc_sec, 2),
    "rtf": round(audio_sec / proc_sec, 1),
    "aligned_span_end": round(word_times[-1]["end"], 2),
    "aligned_span_start": round(word_times[0]["start"], 2),
    "mono_breaks": mono_breaks,
    "peak_ram_mb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024, 1),
    "threads": torch.get_num_threads(),
}
print(json.dumps(out))
# dump full per-word + per-sentence to a sidecar for verification
base = clip_wav.rsplit(".", 1)[0]
json.dump({"summary": out, "sentences": sent_times, "words": word_times},
          open(base + ".align.json", "w"), indent=2)
