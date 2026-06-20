"""Offline forced alignment — the Phase 1 core. Ported from `align_w2v.py`.

Given 16 kHz mono audio + the spoken transcript + the client's sentence offsets,
produce per-word and per-sentence timestamps plus a confidence quality gate.
"""

import time

import torch
import torchaudio.functional as F

from . import config
from .confidence import quality_gate
from .fold import flatten_words, fold_word_times, words_by_sentence
from .model import load_model


def _tokenize(words: list[str], char_index: dict) -> tuple[list[int], list[int]]:
    """Flat letter-token ids + per-word token length (the alignment unit)."""
    tokens: list[int] = []
    wlens: list[int] = []
    blank_sep = char_index.get("|", 0)
    for w in words:
        ids = [char_index[c] for c in w.upper() if c in char_index]
        if not ids:
            ids = [blank_sep]
        wlens.append(len(ids))
        tokens.extend(ids)
    return tokens, wlens


def prepare_transcript(
    speech_text: str, sentence_offsets: list[int]
) -> tuple[list[str], list[int], list[int], list[int]]:
    """Normalize + tokenize the transcript: (flat_words, sentence word counts, flat
    token ids, per-word token lengths). Shared by the batch and streaming aligners so
    both partition + tokenize identically (spec §8: never re-derive sentences)."""
    _model, _labels, char_index = load_model()
    words_per_sentence = words_by_sentence(speech_text, sentence_offsets)
    flat_words, counts = flatten_words(words_per_sentence)
    if not flat_words:
        raise ValueError("empty transcript after normalization")
    if len(flat_words) > config.MAX_WORDS:
        raise ValueError(f"{len(flat_words)} words exceeds cap {config.MAX_WORDS}")
    tokens, wlens = _tokenize(flat_words, char_index)
    return flat_words, counts, tokens, wlens


def align_from_emission(
    emission: "torch.Tensor",
    flat_words: list[str],
    counts: list[int],
    tokens: list[int],
    wlens: list[int],
    n_samples: int,
) -> dict:
    """Build the v1 schema object from a log-softmax emission (1×T×V) via the offline
    forced_align + merge_tokens scorer. Used by batch (right after emitting) AND by the
    streaming aligner at stream end (over its accumulated emission), so the cached object
    is produced by the SAME scorer/confidence gate regardless of which path warmed it."""
    if emission.size(1) <= len(tokens) + 1:
        # More tokens than emission frames — the audio is too short for this text
        # (truncated/garbled TTS). Caller flags + falls back to the estimate.
        raise ValueError("transcript longer than audio (frames < tokens)")

    aligned, scores = F.forced_align(
        emission, torch.tensor([tokens], dtype=torch.int32), blank=0
    )
    spans = F.merge_tokens(aligned[0], scores[0].exp())
    assert len(spans) == len(tokens), (len(spans), len(tokens))

    ratio = n_samples / emission.size(1)
    audio_sec = n_samples / config.SAMPLE_RATE

    word_times: list[dict] = []
    idx = 0
    for w, n in zip(flat_words, wlens):
        sp = spans[idx : idx + n]
        idx += n
        word_times.append(
            {
                "w": w,
                "start": round(config.frame_to_sec(sp[0].start, ratio), 3),
                "end": round(config.frame_to_sec(sp[-1].end, ratio), 3),
                "score": round(sum(s.score for s in sp) / len(sp), 3),
            }
        )

    sentences = fold_word_times(word_times, counts)
    quality = quality_gate(sentences, word_times, audio_sec)

    return {
        "aligner_version": config.ALIGNER_VERSION,
        "audio_sec": round(audio_sec, 3),
        "sentences": sentences,
        "words": word_times,
        "quality": quality,
    }


def align_waveform(
    wav: torch.Tensor,
    speech_text: str,
    sentence_offsets: list[int],
) -> dict:
    """Force-align `wav` (1×N float32 @ 16 kHz) against `speech_text`.

    `sentence_offsets` partition `speech_text` into the SAME sentences the client
    wraps as spans (we never re-derive them — spec §8). Returns the v1 schema dict.
    """
    model, _labels, _char_index = load_model()
    audio_sec = wav.size(1) / config.SAMPLE_RATE

    if audio_sec > config.MAX_AUDIO_SECONDS:
        raise ValueError(f"audio {audio_sec:.1f}s exceeds cap {config.MAX_AUDIO_SECONDS}s")

    flat_words, counts, tokens, wlens = prepare_transcript(speech_text, sentence_offsets)

    t0 = time.time()
    with torch.inference_mode():
        emission, _ = model(wav)
        emission = torch.log_softmax(emission, dim=-1)
    emit_sec = time.time() - t0

    t0 = time.time()
    result = align_from_emission(emission, flat_words, counts, tokens, wlens, wav.size(1))
    align_sec = time.time() - t0

    result["_timing"] = {"emit_sec": round(emit_sec, 3), "align_sec": round(align_sec, 3)}
    return result
