"""PCM -> fragmented-MP4 (AAC-LC) ENCODE, byte-identical to the Vercel app.

The co-located aligner must emit audio bytes indistinguishable from what the Next.js app
produces (src/lib/fmp4.ts), because the audio cache is content-addressed on the clip's
text/voice/format — NOT on the bytes — and the forced alignment is computed against the
decoded audio. ffmpeg's AAC encoder can't reproduce vo-aacenc's bitstream, so instead of
re-encoding here we shell out to the SAME encoder the app ships, bundled into the image at
encoder/encode.mjs (vendored vo-aacenc WASM + mp4-muxer, with creation_time pinned for
determinism). This mirrors how audio.py shells out to ffmpeg for the decode direction.

Torch-free on purpose: importable + testable in the torch-free CI job.
"""

import os
import subprocess
import threading
from pathlib import Path
from typing import Iterable, Iterator

# encoder/encode.mjs sits beside the `aligner` package (…/services/aligner/encoder in the
# repo, /app/encoder in the image). Both overridable for tests / unusual layouts.
_DEFAULT_BUNDLE = Path(__file__).resolve().parent.parent / "encoder" / "encode.mjs"
NODE_BIN = os.environ.get("ENCODER_NODE_BIN", "node")
ENCODER_BUNDLE = Path(os.environ.get("ENCODER_BUNDLE", str(_DEFAULT_BUNDLE)))

# Gemini TTS PCM is s16le, 24 kHz, mono — the encoder's defaults, so the cold path passes
# no flags and the bytes match the app, which also uses these defaults.
TTS_SAMPLE_RATE = 24000
TTS_CHANNELS = 1
TTS_AAC_BITRATE = 64000


class EncodeError(RuntimeError):
    pass


def _argv(rate: int, channels: int, bitrate: int) -> list[str]:
    return [
        NODE_BIN,
        str(ENCODER_BUNDLE),
        "--rate", str(rate),
        "--channels", str(channels),
        "--bitrate", str(bitrate),
    ]


def encode_fmp4(
    pcm: bytes,
    *,
    rate: int = TTS_SAMPLE_RATE,
    channels: int = TTS_CHANNELS,
    bitrate: int = TTS_AAC_BITRATE,
) -> bytes:
    """Encode a whole s16le PCM buffer to a complete fragmented-MP4 (AAC) file.

    Buffered one-shot — for warming the content-addressed cache. subprocess.run pumps
    stdin/stdout concurrently, so a large clip can't deadlock the pipe.
    """
    proc = subprocess.run(
        _argv(rate, channels, bitrate),
        input=pcm,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if proc.returncode != 0:
        raise EncodeError(proc.stderr.decode("utf-8", "replace")[:500])
    if not proc.stdout:
        raise EncodeError("encoder produced no output")
    return proc.stdout


def stream_fmp4(
    pcm_chunks: Iterable[bytes],
    *,
    rate: int = TTS_SAMPLE_RATE,
    channels: int = TTS_CHANNELS,
    bitrate: int = TTS_AAC_BITRATE,
) -> Iterator[bytes]:
    """Encode incrementally: feed s16le PCM chunks in, yield fMP4 fragments out as they're
    produced — the relay streams these straight to Vercel while the same chunks also feed
    the StreamingAligner. The concatenation of yielded bytes equals encode_fmp4(joined PCM)
    byte-for-byte (the encoder buffers partial frames internally, so chunk boundaries don't
    matter — guarded by the Node parity test).

    A writer THREAD pumps stdin while this generator drains stdout, so neither pipe can
    fill and deadlock.
    """
    proc = subprocess.Popen(
        _argv(rate, channels, bitrate),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    feed_error: list[BaseException] = []

    def _feed() -> None:
        try:
            for chunk in pcm_chunks:
                if chunk:
                    proc.stdin.write(chunk)
            proc.stdin.close()
        except BrokenPipeError:
            pass  # encoder exited early; the returncode check below surfaces why
        except BaseException as exc:  # noqa: BLE001 — re-raised on the main thread
            feed_error.append(exc)
            try:
                proc.stdin.close()
            except OSError:
                pass

    writer = threading.Thread(target=_feed, daemon=True)
    writer.start()

    try:
        while True:
            block = proc.stdout.read(64 * 1024)
            if not block:
                break
            yield block
    finally:
        writer.join()
        proc.wait()

    if feed_error:
        raise EncodeError(f"PCM source failed: {feed_error[0]}")
    if proc.returncode != 0:
        raise EncodeError(proc.stderr.read().decode("utf-8", "replace")[:500])
