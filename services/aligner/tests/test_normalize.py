from aligner.normalize import normalize, normalized_words


def test_regnal_roman_expands_to_ordinal():
    # The four canonical cases from the spec (§3b) — read aloud as ordinals.
    assert normalize("Paul VI") == "paul the sixth"
    assert normalize("John XXIII") == "john the twenty third"
    assert normalize("John Paul II") == "john paul the second"


def test_regnal_inside_a_sentence():
    out = normalize("Saint John XXIII placed emphasis on rights.")
    assert "john the twenty third" in out
    assert "xxiii" not in out  # the numeral is gone, not just lowercased


def test_digits_expand_to_words():
    assert normalize("33.") == "thirty three"
    # Plain CARDINAL expansion, ported verbatim from align_w2v.py (the PoC that
    # measured 16 ms). We deliberately do NOT do year-style "nineteen sixty-two"
    # reading — that was never validated against the audio; the cardinal form is.
    assert normalize("section 5 and 12") == "section five and twelve"


def test_apostrophe_is_kept_in_vocab():
    # Contractions must survive — the apostrophe is in the wav2vec2 vocab.
    assert normalize("the Church’s mission isn't done") == "the church's mission isn't done"


def test_punctuation_stripped_and_lowercased():
    assert normalize("Hello, World! (really)") == "hello world really"


def test_hyphen_becomes_two_words():
    assert normalize("thirty-three") == "thirty three"


def test_non_canonical_allcaps_is_left_as_letters_not_a_numeral():
    # "DID" is all roman letters but NOT a canonical numeral — must not expand to
    # a number; it just lowercases (and is preceded by a name to hit the regex).
    out = normalize("Pope DID something")
    assert "the " not in out  # no ordinal injected
    assert "did" in out


def test_empty_and_whitespace():
    assert normalize("") == ""
    assert normalize("   \n\t ") == ""
    assert normalized_words("  ") == []


def test_normalized_words_splits():
    assert normalized_words("Paul VI spoke") == ["paul", "the", "sixth", "spoke"]
