import pytest

from aligner.fold import flatten_words, fold_word_times, words_by_sentence


def _wt(words, dt=0.2):
    """Synthetic monotonic per-word times for a flat word list."""
    out = []
    t = 0.0
    for w in words:
        out.append({"w": w, "start": round(t, 3), "end": round(t + dt, 3), "score": 0.95})
        t += dt
    return out


def test_words_by_sentence_partitions_at_offsets():
    text = "First one. Second two. Third three."
    # offsets at each sentence start (0, after "First one. ", after "Second two. ")
    offsets = [0, text.index("Second"), text.index("Third")]
    wbs = words_by_sentence(text, offsets)
    assert wbs == [["first", "one"], ["second", "two"], ["third", "three"]]


def test_folding_concatenation_equals_whole_normalization():
    # The crux: per-slice normalization concatenated == normalizing the whole
    # text (so folding never drops or invents a word vs the flat alignment).
    from aligner.normalize import normalized_words

    text = "In 1962 the council met. Paul VI then spoke. It was done."
    offsets = [0, text.index("Paul"), text.index("It was")]
    wbs = words_by_sentence(text, offsets)
    flat, counts = flatten_words(wbs)
    assert flat == normalized_words(text)
    assert counts == [len(wbs[0]), len(wbs[1]), len(wbs[2])]


def test_fold_word_times_maps_back_to_sentences():
    words = ["a", "b", "c", "d", "e"]
    times = _wt(words)
    counts = [2, 3]
    sents = fold_word_times(times, counts)
    assert len(sents) == 2
    assert sents[0]["i"] == 0 and sents[0]["start"] == times[0]["start"]
    assert sents[0]["end"] == times[1]["end"]
    assert sents[1]["start"] == times[2]["start"] and sents[1]["end"] == times[4]["end"]


def test_empty_sentence_keeps_index_alignment():
    # A punctuation-only slice (0 words) still occupies its index so sentence k
    # stays aligned with span k; it carries no timing (client estimates it).
    words = ["a", "b", "c"]
    times = _wt(words)
    counts = [2, 0, 1]
    sents = fold_word_times(times, counts)
    assert [s["i"] for s in sents] == [0, 1, 2]
    assert sents[1]["start"] is None
    assert sents[2]["start"] == times[2]["start"]


def test_offsets_must_start_at_zero():
    with pytest.raises(ValueError):
        words_by_sentence("hello world", [3])


def test_offsets_must_be_non_decreasing():
    with pytest.raises(ValueError):
        words_by_sentence("hello world there", [0, 11, 6])


def test_no_offsets_treats_whole_text_as_one_sentence():
    assert words_by_sentence("hello world", []) == [["hello", "world"]]
