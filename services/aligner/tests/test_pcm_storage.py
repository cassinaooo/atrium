"""16 kHz PCM aligner-input artifact storage (torch-free — fakes httpx, no network).

The artifact lets align-render read cached PCM on a miss instead of decoding the m4a
(skips ffmpeg + survives a poison/truncated m4a). These guard the object path + the
GET-hit/miss and best-effort PUT behaviour without a real Supabase.
"""

import httpx

import aligner.config as config
from aligner.storage import AlignStorage


class FakeResp:
    def __init__(self, status_code, content=b""):
        self.status_code = status_code
        self.content = content


class FakeClient:
    """Records requests; returns queued responses (or raises a queued exception)."""

    def __init__(self):
        self.gets: list[tuple] = []
        self.posts: list[dict] = []
        self.next_get: object = FakeResp(404)
        self.next_post: object = FakeResp(200)

    def get(self, url, headers=None):
        self.gets.append((url, headers))
        if isinstance(self.next_get, Exception):
            raise self.next_get
        return self.next_get

    def post(self, url, headers=None, content=None):
        self.posts.append({"url": url, "headers": headers, "content": content})
        if isinstance(self.next_post, Exception):
            raise self.next_post
        return self.next_post


def _storage() -> tuple[AlignStorage, FakeClient]:
    st = AlignStorage(url="https://x.supabase.co", service_key="k", bucket=config.BUCKET)
    fake = FakeClient()
    st._client = fake  # noqa: SLF001 — swap the real httpx client for the fake
    return st, fake


def test_get_pcm16_hit_returns_bytes_from_the_pcm_object():
    st, fake = _storage()
    fake.next_get = FakeResp(200, b"RAW-PCM")
    out = st.get_pcm16("KEY")
    assert out == b"RAW-PCM"
    # Hit the PCM object path specifically, not the m4a / alignment object.
    assert config.pcm_object_key("KEY") in fake.gets[0][0]


def test_get_pcm16_miss_returns_none():
    st, fake = _storage()
    fake.next_get = FakeResp(404)
    assert st.get_pcm16("KEY") is None


def test_get_pcm16_swallows_transport_error():
    st, fake = _storage()
    fake.next_get = httpx.ConnectError("boom")
    assert st.get_pcm16("KEY") is None  # a cache error must fall back to the m4a decode


def test_put_pcm16_upserts_octet_stream_to_the_pcm_object():
    st, fake = _storage()
    st.put_pcm16("KEY", b"RAW-PCM")
    post = fake.posts[0]
    assert config.pcm_object_key("KEY") in post["url"]
    assert post["content"] == b"RAW-PCM"
    assert post["headers"]["x-upsert"] == "true"
    assert post["headers"]["content-type"] == "application/octet-stream"


def test_put_pcm16_never_raises_on_transport_error():
    st, fake = _storage()
    fake.next_post = httpx.ConnectError("boom")
    st.put_pcm16("KEY", b"RAW-PCM")  # best-effort: must not raise
