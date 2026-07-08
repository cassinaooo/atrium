#!/usr/bin/env python3
"""Real word-level alignment for the demo captions.

Gemini-guessed word times drifted (it compresses the timeline around the
performed [sigh]/[gasp] pauses — captions ran up to ~2s AHEAD of the voice by
mid-video, even when aligned per clip). faster-whisper does true acoustic
recognition with word timestamps; we then map OUR verbatim transcript onto
whisper's words with a Needleman-Wunsch alignment (whisper may mis-hear a word
or emit a "(sighs)" token — only its TIMES are trusted, never its text) and
interpolate any transcript word whisper missed.

Usage: whisper-align.py <clean-tts.wav> <transcript.txt>
Prints JSON: [{"w": word, "t": start_seconds}] on the wav's clock.
"""
import json
import re
import sys

from faster_whisper import WhisperModel

WAV, TXT = sys.argv[1], sys.argv[2]
transcript = open(TXT).read().split()

model = WhisperModel("base.en", device="cpu", compute_type="int8")
segments, _ = model.transcribe(WAV, language="en", beam_size=5, word_timestamps=True)
heard = [w for seg in segments for w in seg.words]


def norm(s: str) -> str:
    return re.sub(r"[^a-z0-9']", "", s.lower())


# Needleman-Wunsch over normalized tokens: match=2, mismatch=-1, gap=-1.
A = [norm(w) for w in transcript]
B = [norm(w.word) for w in heard]
n, m = len(A), len(B)
score = [[0] * (m + 1) for _ in range(n + 1)]
for i in range(1, n + 1):
    score[i][0] = -i
for j in range(1, m + 1):
    score[0][j] = -j
for i in range(1, n + 1):
    for j in range(1, m + 1):
        s = 2 if A[i - 1] and A[i - 1] == B[j - 1] else -1
        score[i][j] = max(score[i - 1][j - 1] + s, score[i - 1][j] - 1, score[i][j - 1] - 1)

times: list[float | None] = [None] * n
i, j = n, m
while i > 0 and j > 0:
    s = 2 if A[i - 1] and A[i - 1] == B[j - 1] else -1
    if score[i][j] == score[i - 1][j - 1] + s:
        if s == 2:
            times[i - 1] = heard[j - 1].start
        i, j = i - 1, j - 1
    elif score[i][j] == score[i - 1][j] - 1:
        i -= 1
    else:
        j -= 1

# Interpolate the unmatched words between their timed neighbours.
matched = sum(t is not None for t in times)
anchors = [(k, t) for k, t in enumerate(times) if t is not None]
if not anchors:
    sys.exit("no words matched — whisper heard nothing recognizable")
for k in range(n):
    if times[k] is None:
        prev = next(((ak, at) for ak, at in reversed(anchors) if ak < k), None)
        nxt = next(((ak, at) for ak, at in anchors if ak > k), None)
        if prev and nxt:
            times[k] = prev[1] + (nxt[1] - prev[1]) * (k - prev[0]) / (nxt[0] - prev[0])
        else:
            times[k] = prev[1] if prev else nxt[1]

print(json.dumps([{"w": w, "t": round(t, 3)} for w, t in zip(transcript, times)]))
print(f"whisper: {matched}/{n} words matched acoustically ({len(heard)} heard)", file=sys.stderr)
