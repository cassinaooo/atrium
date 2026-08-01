"""`get_audio` missing-object classification (torch-free — fakes the client, no network).

The bug these guard: Supabase Storage answers a MISSING object with **400 + a not_found
JSON body**, not a bare 404. `get_audio` only checked `status_code == 404`, so its
"audio not found" branch was dead code and the 400 escaped `raise_for_status()` as an
`HTTPStatusError` — turning the routine "this paragraph isn't synthesized yet" state
(the read-through /align warms ahead of playback) into hundreds of prod Sentry errors.

Responses are REAL `httpx.Response` objects, so `.json()` / `.raise_for_status()` behave
exactly as they do against Supabase — only the transport is faked.
"""

import httpx
import pytest

import aligner.config as config
from aligner.storage import AlignStorage, AudioNotFound, StorageError

REQ = httpx.Request("GET", "https://x.supabase.co/storage/v1/object/snippet-audio/KEY.m4a")


def resp(status: int, *, json_body=None, content: bytes = b"") -> httpx.Response:
    kwargs = {"json": json_body} if json_body is not None else {"content": content}
    return httpx.Response(status, request=REQ, **kwargs)


class FakeClient:
    def __init__(self, response):
        self.response = response
        self.gets: list[str] = []

    def get(self, url, headers=None):
        self.gets.append(url)
        return self.response


def _storage(response) -> tuple[AlignStorage, FakeClient]:
    st = AlignStorage(url="https://x.supabase.co", service_key="k", bucket=config.BUCKET)
    fake = FakeClient(response)
    st._client = fake  # noqa: SLF001 — swap the real httpx client for the fake
    return st, fake


# The shape prod actually returns for a missing object — the one that was misclassified.
SUPABASE_NOT_FOUND = {"statusCode": "404", "error": "not_found", "message": "Object not found"}


def test_get_audio_hit_returns_the_bytes():
    st, fake = _storage(resp(200, content=b"M4A-BYTES"))
    assert st.get_audio("KEY") == b"M4A-BYTES"
    assert fake.gets[0].endswith("/KEY.m4a")  # the m4a object, not the pcm/alignment sidecar


def test_supabase_400_not_found_body_is_audio_not_found_not_an_http_error():
    """The regression: 400 + not_found body must NOT escape as an HTTPStatusError."""
    st, _ = _storage(resp(400, json_body=SUPABASE_NOT_FOUND))
    with pytest.raises(AudioNotFound):
        st.get_audio("KEY")


def test_bare_404_is_also_audio_not_found():
    st, _ = _storage(resp(404, json_body={"message": "Object not found"}))
    with pytest.raises(AudioNotFound):
        st.get_audio("KEY")


def test_legacy_not_found_spelling_is_recognised():
    """Older storage-api spells it `Not found` with no statusCode — still a miss."""
    st, _ = _storage(resp(400, json_body={"error": "Not found", "message": "Object not found"}))
    with pytest.raises(AudioNotFound):
        st.get_audio("KEY")


@pytest.mark.parametrize(
    "response",
    [
        pytest.param(resp(400, json_body={"error": "invalid_request", "message": "bad key"}),
                     id="genuine-400"),
        pytest.param(resp(400, content=b"<html>gateway</html>"), id="400-unparseable-body"),
        pytest.param(resp(401, json_body={"message": "Invalid JWT"}), id="401-bad-service-key"),
        pytest.param(resp(403, json_body={"message": "forbidden"}), id="403"),
        pytest.param(resp(500, json_body={"message": "boom"}), id="500-outage"),
    ],
)
def test_real_errors_still_raise_so_they_reach_sentry(response):
    """Only a MISS is downgraded — a bad key / outage must stay a captured failure."""
    st, _ = _storage(response)
    with pytest.raises(httpx.HTTPStatusError):
        st.get_audio("KEY")


def test_audio_not_found_is_a_storage_error():
    """Subclassing keeps any existing `except StorageError` handler working."""
    assert issubclass(AudioNotFound, StorageError)
