"""Transcript normalization to the wav2vec2 vocab (a-z + apostrophe).

This MUST match what the TTS engine actually SPOKE, not the written form — the
aligner aligns the spoken audio to these characters. Ported from `align_w2v.py`
(`prototypes/forced-alignment/`) and generalized so regnal roman numerals don't
need a hardcoded per-pope list:

  - "Paul VI"        -> "paul the sixth"
  - "John XXIII"     -> "john the twenty three"
  - "John Paul II"   -> "john paul the second"
  - "33."            -> "thirty three"

The wav2vec2 / 960h vocab has NO digits, so digits and roman regnal numerals are
expanded to spoken words; the apostrophe IS in-vocab (contractions kept). Verified
against ASR in the feasibility study (FEASIBILITY_REPORT.md §"Gotchas").
"""

import re

from num2words import num2words

# A canonical roman numeral (1..3999), used both to validate a candidate and to
# avoid mangling all-caps words that merely look roman ("DID", "MIX" are NOT
# canonical because of letter order / repetition rules).
_ROMAN_RE = re.compile(
    r"^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$"
)

# A capitalized name (one or more capitalized words) immediately followed by a
# roman numeral — the regnal pattern ("Paul VI", "John Paul II"). We expand the
# numeral to its ORDINAL spoken form ("the sixth", "the second"), which is how a
# regnal numeral is read aloud. Scoped to a preceding Name so a stray "I"/"V"
# pronoun or all-caps word elsewhere is left alone.
_REGNAL_RE = re.compile(r"\b([A-Z][a-zA-Z]*(?:\s+[A-Z][a-zA-Z]*)*)\s+([IVXLCDM]+)\b")

# Standalone integer.
_DIGIT_RE = re.compile(r"\b\d+\b")


def _roman_to_int(s: str) -> int:
    vals = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
    total = 0
    prev = 0
    for ch in reversed(s):
        v = vals[ch]
        total += -v if v < prev else v
        prev = max(prev, v)
    return total


def _expand_regnal(text: str) -> str:
    def repl(m: re.Match) -> str:
        name, roman = m.group(1), m.group(2)
        if not _ROMAN_RE.match(roman):
            return m.group(0)  # not a canonical numeral — leave untouched
        ordinal = num2words(_roman_to_int(roman), to="ordinal")  # 23 -> "twenty-third"
        return f"{name} the {ordinal}"

    return _REGNAL_RE.sub(repl, text)


def _expand_digits(text: str) -> str:
    return _DIGIT_RE.sub(lambda m: num2words(int(m.group())), text)


def normalize(text: str) -> str:
    """Normalize spoken text to the model vocab. Pure; safe to call per-sentence."""
    # Regnal expansion keys on capitalization, so it runs BEFORE lowercasing.
    text = _expand_regnal(text)
    text = _expand_digits(text)
    text = text.lower().replace("’", "'").replace("-", " ")
    text = re.sub(r"[^a-z' ]", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def normalized_words(text: str) -> list[str]:
    """Normalized whitespace-split tokens (the unit the aligner tokenizes)."""
    n = normalize(text)
    return n.split() if n else []
