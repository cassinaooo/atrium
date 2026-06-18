# Forced-alignment PoC (reference / scratchpad)

Reference implementations + benchmarks behind the **sentence-seek alignment** feature:
force-align the known transcript to the generated Gemini-TTS audio to get real per-word /
per-sentence timestamps (~16 ms), replacing the ~0.7 s text-only char-weight estimate.

**This folder is reference material, not app code** — it is excluded from the Node toolchain
(eslint `globalIgnores`) and is not built or run by CI. The canonical design that productizes
all of this is **`ALIGNMENT_SERVICE_SPEC.md`** (service + integration, both phases).

## Headline results (measured here, on real Gemini-Orion audio)
- Forced alignment: sentence-start **median 16 ms** vs real acoustic pauses (text-only ceiling ≈ 0.7 s).
- Model: **MIT `WAV2VEC2_ASR_BASE_960H`** + `torchaudio.functional.forced_align`, int8. **Not `MMS_FA`** (CC-BY-NC).
- Streaming: chunked emission (**100 ms overlap**) ⊕ online Viterbi commit (**200 ms lag**) == offline, O(N), no blow-up.

## File index
| file | what |
|---|---|
| `ALIGNMENT_SERVICE_SPEC.md` | **canonical** implementation spec (service + integration) |
| `FEASIBILITY_REPORT.md` | accuracy / latency / GPU / license feasibility report |
| `HEURISTICS_FINDINGS.md` | text-only timing heuristics — why they plateau at ~0.7 s |
| `align_w2v.py` | MIT wav2vec2 aligner: load+int8, normalization, forced_align, word→sentence folding |
| `align_bench.py` | MMS_FA batch aligner used to produce the gold timings |
| `poc_stream.py` | Rung 1: prefix-alignment fidelity + stability |
| `poc3.py` | option 3: online CTC Viterbi + fixed-lag commit (the blow-up fix) |
| `poc23.py` | option 2: frame-aligned chunked/streaming emission |
| `rung23.py` | Rung 2/3: streaming `synth → aligner` pipe + measured lead |
| `stream_synth.mjs` / `synth.mjs` | streaming / buffered Gemini TTS clients |
| `speakable.mjs` / `sentences.mjs` | `markdownToSpeakableText` + `Intl.Segmenter` sentence offsets (mirror app) |
| `build_heuristics.py`, `heuristics{2,3,4}.py` | text-only timing heuristic ladder + benchmarks |
| `eval_pauses.py`, `sent_verify.py`, `spotcheck.py`, `asr.mjs` | verification harnesses |
| `spoken.txt`, `sentences.json` | sample corpus (one encyclical section) + its sentence boundaries |

## Regenerating the audio fixtures (excluded from git — multi-MB binaries)
```
# 1. spoken text + sentence boundaries are checked in (spoken.txt, sentences.json)
# 2. synth 24 kHz PCM, wrap to m4a, decode to 16 kHz wav:
node synth.mjs spoken.txt big                 # -> big.pcm (Vertex Gemini TTS, Orion)
ffmpeg -f s16le -ar 24000 -ac 1 -i big.pcm -c:a aac -b:a 64k big.m4a
ffmpeg -i big.m4a -ar 16000 -ac 1 big.16k.wav
# 3. gold offline alignment:
python align_bench.py big.16k.wav sentences.json 4   # -> big.16k.align.json
# then poc_stream.py / poc3.py / poc23.py / rung23.py
```

## Requirements
CPU-only `torch`/`torchaudio`, `soundfile`, `numpy`, `num2words`, `cmudict`, `syllables`,
`scipy` (see `requirements.txt`); a static `ffmpeg`; Node 20 for the `.mjs` clients; Vertex
access (`gcloud auth print-access-token`) for synthesis. Built/run with `uv` on the bench VM.
