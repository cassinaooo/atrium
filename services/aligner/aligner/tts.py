"""Gemini TTS synthesis (Vertex REST) — the Python port of src/lib/tts.ts.

Co-locating synth with alignment means the aligner calls Vertex itself and fans the
resulting 24 kHz PCM to BOTH the byte-identical encoder (encode.py → m4a cache) and the
StreamingAligner (→ alignment rows), in one process. To keep the content-addressed audio
cache coherent, this MUST request synthesis identically to the app: same model, same voice,
same request body → the same PCM the app would have produced → the same audio_key.

The cache-key inputs (model, voice, spoken text) are owned by the app and passed in on the
request; the constants here are only defaults that mirror src/lib/tts-config.ts. If the app
changes its model/voice, the app's key changes too and old clips miss — so the aligner just
honors whatever the request asks for.

Vertex auth (google-auth) is imported LAZILY so the module loads (and unit-tests run) with
no creds and no network — mirroring vertex-auth.ts's lazy memoized auth.
"""

import base64
import json
import os
from typing import Iterator, Optional

import httpx

# Mirror src/lib/tts-config.ts. Defaults only — the request carries the authoritative
# values (they're part of the app's cache key).
DEFAULT_MODEL = "gemini-3.1-flash-tts-preview"
DEFAULT_VOICE = "Orion"

# Mirror src/lib/fmp4.ts: Gemini TTS returns s16le, 24 kHz, mono PCM.
TTS_SAMPLE_RATE = 24000

_LOCATION = os.environ.get("VERTEX_LOCATION", "us-central1")
_SCOPE = "https://www.googleapis.com/auth/cloud-platform"


class SynthError(RuntimeError):
    pass


# --- Auth (lazy, memoized — mirrors vertex-auth.ts) --------------------------

_cached_creds = None  # google.oauth2 / google.auth credentials, memoized at module scope


def reset_auth_cache() -> None:
    """Test-only: drop the memoized credentials so each case starts clean."""
    global _cached_creds
    _cached_creds = None


def _resolve_credentials():
    """Return (credentials, project_from_key). Lazily imports google-auth so importing
    this module never requires the dep or does I/O."""
    global _cached_creds
    if _cached_creds is not None:
        return _cached_creds
    raw = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS_JSON")
    if raw and raw.strip():
        from google.oauth2 import service_account  # lazy

        info = json.loads(raw)
        creds = service_account.Credentials.from_service_account_info(info, scopes=[_SCOPE])
        _cached_creds = (creds, info.get("project_id"))
    else:
        import google.auth  # lazy

        creds, project = google.auth.default(scopes=[_SCOPE])
        _cached_creds = (creds, project)
    return _cached_creds


def _resolve_project_and_token() -> tuple[str, str]:
    """Mint (project, access_token) for Vertex. Mocked wholesale in unit tests."""
    from google.auth.transport.requests import Request  # lazy

    creds, project_from_key = _resolve_credentials()
    creds.refresh(Request())
    if not creds.token:
        raise SynthError("failed to obtain a Google access token for Vertex")
    project = os.environ.get("VERTEX_PROJECT_ID") or project_from_key
    if not project:
        raise SynthError(
            "Missing GCP project ID for Vertex AI — set VERTEX_PROJECT_ID or GOOGLE_APPLICATION_CREDENTIALS_JSON"
        )
    return project, creds.token


def _endpoint(project: str, model: str, op: str) -> str:
    return (
        f"https://{_LOCATION}-aiplatform.googleapis.com/v1/projects/{project}"
        f"/locations/{_LOCATION}/publishers/google/models/{model}:{op}"
    )


def _request_body(text: str, voice: str) -> dict:
    # Byte-for-byte the same shape as tts.ts ttsRequestBody — a different body could yield
    # different audio for the same text and break the content-addressed cache.
    return {
        "contents": [{"role": "user", "parts": [{"text": text}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}},
        },
    }


def _extract_inline_pcm(payload: dict) -> Optional[bytes]:
    """Pull base64 inlineData audio out of a generateContent candidate, or None."""
    try:
        data = payload["candidates"][0]["content"]["parts"][0]["inlineData"]["data"]
    except (KeyError, IndexError, TypeError):
        return None
    return base64.b64decode(data) if data else None


# --- Synthesis --------------------------------------------------------------


def synthesize_pcm(
    text: str,
    voice: str = DEFAULT_VOICE,
    *,
    model: str = DEFAULT_MODEL,
    client: Optional[httpx.Client] = None,
) -> bytes:
    """Buffered synth → raw s16le 24 kHz mono PCM. One generateContent call. `client` is
    injectable for tests (httpx.MockTransport); a real one is created otherwise."""
    project, token = _resolve_project_and_token()
    own = client is None
    cl = client or httpx.Client(timeout=120)
    try:
        res = cl.post(
            _endpoint(project, model, "generateContent"),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            json=_request_body(text, voice),
        )
        if res.status_code != 200:
            raise SynthError(f"Vertex TTS failed: {res.status_code} {res.text[:300]}".strip())
        pcm = _extract_inline_pcm(res.json())
        if not pcm:
            raise SynthError("Vertex TTS returned no audio data")
        return pcm
    finally:
        if own:
            cl.close()


def stream_pcm(
    text: str,
    voice: str = DEFAULT_VOICE,
    *,
    model: str = DEFAULT_MODEL,
    client: Optional[httpx.Client] = None,
) -> Iterator[bytes]:
    """Streaming synth → raw s16le 24 kHz PCM chunks as Gemini produces them
    (streamGenerateContent SSE). The live path: each chunk is fed to BOTH the encoder
    (fMP4 fragments → relay) and the StreamingAligner. Concatenating the chunks yields the
    SAME PCM as synthesize_pcm, so the cached clip is byte-identical either way.

    `client` is injectable for tests. Raises SynthError on a non-200 or if no audio arrived.
    """
    project, token = _resolve_project_and_token()
    own = client is None
    cl = client or httpx.Client(timeout=120)

    def _gen() -> Iterator[bytes]:
        got_audio = False
        try:
            with cl.stream(
                "POST",
                _endpoint(project, model, "streamGenerateContent?alt=sse"),
                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
                json=_request_body(text, voice),
            ) as res:
                if res.status_code != 200:
                    body = res.read().decode("utf-8", "replace")[:300]
                    raise SynthError(f"Vertex TTS stream failed: {res.status_code} {body}".strip())
                for line in res.iter_lines():
                    if not line or not line.startswith("data:"):
                        continue
                    try:
                        evt = json.loads(line[5:].strip())
                    except json.JSONDecodeError:
                        continue
                    pcm = _extract_inline_pcm(evt)
                    if pcm:
                        got_audio = True
                        yield pcm
            if not got_audio:
                raise SynthError("Vertex TTS stream returned no audio data")
        finally:
            if own:
                cl.close()

    return _gen()
