"""Gemini TTS synth port (torch-free, no creds).

Auth is mocked wholesale (_resolve_project_and_token) and Vertex is faked with
httpx.MockTransport, so these run anywhere — they guard the wire contract that keeps the
co-located synth byte-compatible with the app: the exact request body, the endpoint shape,
and PCM extraction for both the buffered and streaming paths.
"""

import base64
import json

import httpx
import pytest

from aligner import tts


@pytest.fixture(autouse=True)
def _fake_auth(monkeypatch):
    monkeypatch.setattr(tts, "_resolve_project_and_token", lambda: ("proj-123", "tok-abc"))
    tts.reset_auth_cache()


def _inline_audio_payload(pcm: bytes) -> dict:
    b64 = base64.b64encode(pcm).decode("ascii")
    return {"candidates": [{"content": {"parts": [{"inlineData": {"data": b64}}]}}]}


def test_request_body_matches_the_app_contract():
    # Must equal src/lib/tts.ts ttsRequestBody — a drift here desyncs the cache.
    assert tts._request_body("hello", "Orion") == {
        "contents": [{"role": "user", "parts": [{"text": "hello"}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {"voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Orion"}}},
        },
    }


def test_endpoint_shape():
    ep = tts._endpoint("proj-123", "gemini-3.1-flash-tts-preview", "generateContent")
    assert ep == (
        "https://us-central1-aiplatform.googleapis.com/v1/projects/proj-123"
        "/locations/us-central1/publishers/google/models/"
        "gemini-3.1-flash-tts-preview:generateContent"
    )


def test_synthesize_pcm_returns_decoded_audio_and_sends_correct_request():
    pcm = b"\x01\x02\x03\x04" * 16
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json=_inline_audio_payload(pcm))

    client = httpx.Client(transport=httpx.MockTransport(handler))
    out = tts.synthesize_pcm("hello world", "Orion", client=client)

    assert out == pcm
    assert seen["url"].endswith(":generateContent")
    assert seen["auth"] == "Bearer tok-abc"
    assert seen["body"]["contents"][0]["parts"][0]["text"] == "hello world"


def test_synthesize_pcm_raises_on_non_200():
    client = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(500, text="boom")))
    with pytest.raises(tts.SynthError):
        tts.synthesize_pcm("x", client=client)


def test_synthesize_pcm_raises_when_no_audio():
    client = httpx.Client(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"candidates": []}))
    )
    with pytest.raises(tts.SynthError):
        tts.synthesize_pcm("x", client=client)


def test_stream_pcm_yields_chunks_in_order():
    parts = [b"AAAA", b"BBBB", b"CCCC"]
    sse = "".join(
        f"data: {json.dumps(_inline_audio_payload(p))}\n" for p in parts
    ).encode("utf-8")

    def handler(request: httpx.Request) -> httpx.Response:
        assert "streamGenerateContent" in str(request.url)
        return httpx.Response(200, content=sse)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    chunks = list(tts.stream_pcm("hello", "Orion", client=client))
    assert chunks == parts
    assert b"".join(chunks) == b"AAAABBBBCCCC"


def test_stream_pcm_raises_when_no_audio():
    client = httpx.Client(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"data: {}\n"))
    )
    with pytest.raises(tts.SynthError):
        list(tts.stream_pcm("x", client=client))
