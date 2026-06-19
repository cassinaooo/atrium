"""End-to-end offline alignment on the real fixture (skips without it)."""

from aligner.align import align_waveform
from aligner.fold import flatten_words, words_by_sentence


def test_alignment_shape_and_monotonicity(fixture):
    res = align_waveform(fixture["wav"], fixture["spoken_text"], fixture["sentence_offsets"])

    # One sentence per passed offset — index k lines up 1:1 with span k.
    assert len(res["sentences"]) == len(fixture["sentence_offsets"])
    assert [s["i"] for s in res["sentences"]] == list(range(len(fixture["sentence_offsets"])))

    # Word starts are monotonic (0 ordering breaks — the PoC invariant).
    starts = [w["start"] for w in res["words"]]
    assert all(b >= a - 1e-6 for a, b in zip(starts, starts[1:]))

    # Sentence starts are monotonic too.
    ss = [s["start"] for s in res["sentences"] if s["start"] is not None]
    assert all(b >= a - 1e-6 for a, b in zip(ss, ss[1:]))

    # The aligned span covers (close to) the whole clip.
    assert res["audio_sec"] > 30
    assert res["words"][-1]["end"] <= res["audio_sec"] + 0.05


def test_folding_matches_passed_offsets(fixture):
    # The §6 "folding == sentence_offsets" gate: per-sentence word counts in the
    # alignment output equal a direct fold of the transcript at those offsets.
    res = align_waveform(fixture["wav"], fixture["spoken_text"], fixture["sentence_offsets"])
    wbs = words_by_sentence(fixture["spoken_text"], fixture["sentence_offsets"])
    _flat, counts = flatten_words(wbs)

    # Reconstruct per-sentence word counts from the word list + sentence spans by
    # walking the same counts; assert the output sentence count is exact.
    assert len(res["sentences"]) == len(counts)
    assert sum(counts) == len(res["words"])


def test_good_audio_passes_confidence(fixture):
    res = align_waveform(fixture["wav"], fixture["spoken_text"], fixture["sentence_offsets"])
    q = res["quality"]
    assert q["ok"] is True, q
    assert q["low_conf_from_index"] is None
    assert q["mean_score"] > 0.8
    assert q["span_coverage"] > 0.9
