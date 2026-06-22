"""fMP4/AAC encoder shell-out (torch-free).

Exercises encode.py against the committed encoder bundle (encoder/encode.mjs). The
CROSS-LANGUAGE byte-identity with the Vercel app is proven on the Node side
(tests/unit/aligner-encoder-parity.test.ts: in-process pcmToFmp4 == the bundle as a
subprocess); since encode.py invokes that exact same bundle, here we only verify the
Python wrapper drives it correctly: valid + deterministic output, and that the streaming
generator's concatenation equals the buffered one-shot byte-for-byte.
"""

import array
import math
import shutil
import sys

import pytest

from aligner import encode

requires_node = pytest.mark.skipif(
    shutil.which(encode.NODE_BIN) is None or not encode.ENCODER_BUNDLE.exists(),
    reason="node and encoder/encode.mjs are required for the encode shell-out",
)


def sine_pcm(seconds: float, rate: int = 24000, freq: int = 440) -> bytes:
    n = int(seconds * rate)
    samples = array.array(
        "h", (int(round(math.sin(2 * math.pi * freq * i / rate) * 12000)) for i in range(n))
    )
    if sys.byteorder == "big":  # the wire format is s16LE
        samples.byteswap()
    return samples.tobytes()


def _chunks(data: bytes, size: int):
    for off in range(0, len(data), size):
        yield data[off : off + size]


@requires_node
def test_encode_fmp4_produces_a_valid_fragmented_mp4():
    out = encode.encode_fmp4(sine_pcm(0.5))
    assert len(out) > 200
    for box in (b"ftyp", b"moov", b"moof", b"mdat"):
        assert box in out, f"missing {box!r} box"


@requires_node
def test_encode_fmp4_is_deterministic():
    pcm = sine_pcm(0.5)
    assert encode.encode_fmp4(pcm) == encode.encode_fmp4(pcm)


@requires_node
def test_stream_fmp4_concatenation_equals_buffered():
    pcm = sine_pcm(0.7)
    # An odd chunk size that splits both AAC frames and individual samples.
    streamed = b"".join(encode.stream_fmp4(_chunks(pcm, 999)))
    assert streamed == encode.encode_fmp4(pcm)


@requires_node
def test_encode_error_on_garbage_node_invocation(monkeypatch):
    # A non-existent bundle path must raise EncodeError, not hang or return junk.
    monkeypatch.setattr(encode, "ENCODER_BUNDLE", encode.ENCODER_BUNDLE.parent / "nope.mjs")
    with pytest.raises(encode.EncodeError):
        encode.encode_fmp4(sine_pcm(0.1))
