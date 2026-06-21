"""Measured constants for the forced-alignment service.

Every value here is grounded in the PoC (see ALIGNMENT_SERVICE_SPEC.md §0/§23).
Do not "tune" these without re-running the bench — they are evidence, not taste.
"""

import hashlib

# Bumping this invalidates every cached alignment object (the cache key embeds it
# as `{key}.align.v{ALIGNER_VERSION}.{offsets_tag}.json`). Bump when the model,
# normalization, or output schema changes in a way that should re-align existing
# audio. A SEGMENTATION change (different sentence offsets, same audio) busts
# automatically via the offsets_tag below — no version bump needed for that.
ALIGNER_VERSION = 1

# MIT-licensed English model (NOT MMS_FA — that is CC-BY-NC). Same algorithm
# (torchaudio.functional.forced_align), equivalent English accuracy, faster +
# smaller. See FEASIBILITY_REPORT.md "License (decisive)".
MODEL_PIPELINE = "WAV2VEC2_ASR_BASE_960H"

# The aligner operates at 16 kHz mono — what wav2vec2 was trained on.
SAMPLE_RATE = 16000

# wav2vec2 emits one frame per 320 input samples = 20 ms @ 16 kHz. Used to turn
# frame indices into seconds and to size streaming windows.
FRAME_SAMPLES = 320
FRAME_MS = 20

# --- Streaming constants (Phase 2 producer; proven here in Phase 1 tests) ------
# Frame-aligned chunked emission needs this much context overlap to match a full
# pass exactly (poc23.py: 0 ms degrades, 100 ms suffices).
CHUNK_OVERLAP_MS = 100
# Online CTC Viterbi commits each token at this fixed lag; at 200 ms (10 frames)
# committed times equal offline forced_align exactly (poc3.py: 0/2100 mismatch).
COMMIT_LAG_MS = 200
COMMIT_LAG_FRAMES = COMMIT_LAG_MS // FRAME_MS  # 10

# How many core frames the live producer emits per model forward pass. This is a
# LATENCY/throughput knob, NOT an accuracy constant: chunked emission with
# CHUNK_OVERLAP_MS context equals a full pass for ANY chunk size (poc23). 250 frames
# (~5 s of audio) is the measured throughput sweet spot on the int8 CPU model
# (~2.4× realtime); smaller segments lose throughput to per-forward-pass overhead and
# larger ones to wav2vec2's O(L²) attention — both drop the lead over the playhead.
STREAM_CHUNK_FRAMES = 250

# --- Confidence gate (TTS audio≠text / tail-truncation detector) ---------------
# Per-word alignment score below this is "bad" (good audio ≈ 0.96, audio≠text ≈
# 0.01). A trailing run of bad words flags TTS tail-truncation.
CONFIDENCE_FLOOR = 0.5
# A trailing low-confidence run at least this long (sentences) trips the gate.
LOW_CONF_RUN = 1
# If the aligned span covers less than this fraction of the audio, the transcript
# and audio disagree on length → flag.
MIN_SPAN_COVERAGE = 0.6

# --- Blow-up / hard caps (spec §5) ---------------------------------------------
# Per-paragraph scope keeps these comfortable; they are a backstop, not a target.
MAX_AUDIO_SECONDS = 180.0  # refuse a single request longer than this
MAX_WORDS = 4000

# Storage bucket — alignment lives beside the audio it describes.
BUCKET = "snippet-audio"


def offsets_tag(sentence_offsets: list[int]) -> str:
    """Short content hash of the sentence partition (the per-sentence char offsets).

    Folded into the alignment object key so a CHUNKING change (different offsets,
    SAME spoken text → SAME audio key) busts the cached alignment. The alignment's
    per-sentence folding is a function of these offsets, but the audio cache is keyed
    on spoken text only — so without this, a re-chunk silently serves an alignment
    folded by the OLD partition (wrong sentence count/bounds → the app drops back to
    the char estimate). MUST match the app's `offsetsTag` (src/lib/alignment.ts)
    byte-for-byte: comma-joined decimal ints, sha256, first 12 hex chars.
    """
    raw = ",".join(str(int(o)) for o in sentence_offsets)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]


def align_object_key(audio_key: str, offsets_tag: str, version: int = ALIGNER_VERSION) -> str:
    """Storage object path for an audio key's alignment, pinned to the aligner
    version AND the sentence partition (offsets_tag) that produced it."""
    return f"{audio_key}.align.v{version}.{offsets_tag}.json"


# The aligner-INPUT artifact: 16 kHz mono s16le PCM cached beside the audio, keyed by the
# SAME content hash (clipKey/audio_key — NOT the offsets, since PCM is partition-agnostic).
# align-render reads this on a miss instead of decoding the m4a — skipping ffmpeg AND
# surviving a truncated / "moov atom not found" m4a (the batch download path's poison-cache
# failure; the live tee was already immune because it aligns the teed PCM). PCM is
# ALIGNER-ONLY — never served to the client (≫ larger than fMP4, not MSE-appendable). Bump
# the version if the PCM rate/format changes; additive, so no migration.
PCM_ARTIFACT_VERSION = 1


def pcm_object_key(audio_key: str, version: int = PCM_ARTIFACT_VERSION) -> str:
    """Storage object path for an audio key's cached 16 kHz mono s16le PCM artifact."""
    return f"{audio_key}.pcm16.v{version}.raw"


def frame_to_sec(frame: float, ratio: float) -> float:
    """Emission frame index -> seconds, given samples-per-frame `ratio`."""
    return frame * ratio / SAMPLE_RATE
