"""Fold word-level alignment into sentences using the offsets the CLIENT passed.

The single most important invariant of the whole feature: alignment sentence `k`
must be the SAME sentence the reading view wraps as `<span data-sentence=k>`. We
guarantee that by NEVER re-deriving sentence boundaries in Python (spec §8). The
Next.js side computes `sentence_offsets` (char offsets into `speech_text`, the
same `chunkRanges` segmentation that produces the spans) and hands them in; here
we only slice by those offsets, normalize each slice, and count its words.
"""

from .normalize import normalized_words


def words_by_sentence(speech_text: str, sentence_offsets: list[int]) -> list[list[str]]:
    """Split `speech_text` at `sentence_offsets` and normalize each slice.

    `sentence_offsets` are sorted char offsets of each sentence's START in
    `speech_text`; the first is 0 and each sentence runs to the next offset (the
    last to end-of-text). Returns one normalized word-list per sentence (possibly
    empty for a whitespace/punctuation-only slice).
    """
    if not sentence_offsets:
        return [normalized_words(speech_text)]
    if sentence_offsets[0] != 0:
        raise ValueError(f"sentence_offsets must start at 0, got {sentence_offsets[0]}")
    if any(b < a for a, b in zip(sentence_offsets, sentence_offsets[1:])):
        raise ValueError("sentence_offsets must be non-decreasing")
    bounds = list(sentence_offsets) + [len(speech_text)]
    return [normalized_words(speech_text[bounds[k] : bounds[k + 1]]) for k in range(len(sentence_offsets))]


def flatten_words(words_per_sentence: list[list[str]]) -> tuple[list[str], list[int]]:
    """Flat word list + per-sentence word COUNT (for re-folding aligned times)."""
    flat: list[str] = []
    counts: list[int] = []
    for ws in words_per_sentence:
        counts.append(len(ws))
        flat.extend(ws)
    return flat, counts


def fold_word_times(word_times: list[dict], counts: list[int]) -> list[dict]:
    """Fold flat per-word times into per-sentence spans using sentence word counts.

    A sentence with no words (count 0 — e.g. a punctuation-only slice) is emitted
    with no timing so sentence index `k` still lines up 1:1 with span `k`; the
    client treats a null-start sentence as "estimate this one".
    """
    out: list[dict] = []
    idx = 0
    for i, n in enumerate(counts):
        if n == 0:
            out.append({"i": i, "start": None, "end": None, "score": None})
            continue
        span = word_times[idx : idx + n]
        idx += n
        out.append(
            {
                "i": i,
                "start": span[0]["start"],
                "end": span[-1]["end"],
                "score": round(sum(w["score"] for w in span) / n, 3),
            }
        )
    return out
