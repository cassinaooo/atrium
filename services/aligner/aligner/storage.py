"""Supabase Storage access for the aligner (httpx REST — no supabase-py).

Reads the generated audio (`{key}.m4a`) and writes the alignment sidecar
(`{key}.align.v{V}.{offsets_tag}.json`) in the SAME `snippet-audio` bucket the app's
audio cache uses, so alignment is content-addressed on the audio AND the sentence
partition that produced its folding (a re-chunk busts only the alignment, not the
audio — see config.offsets_tag). The service key is
read from env at runtime (loaded by the operator into Secret Manager → Cloud Run);
it is NEVER logged and audio bytes are NEVER logged (spec §6).
"""

import json
import os

import httpx

from . import config
from .telemetry import log as _log


class StorageError(RuntimeError):
    pass


class AudioNotFound(StorageError):
    """The clip's `{key}.m4a` isn't in the cache (yet).

    EXPECTED, not a failure: the app's read-through `/align` fires on a client miss, and
    the reader warms alignment AHEAD of playback — so a paragraph the user hasn't played
    routinely has no synthesized audio yet. Callers surface it as a "not ready", never as
    an error (see app.align / service.backfill).
    """


def _is_missing(r: httpx.Response) -> bool:
    """Did this object request 404 — under either shape Supabase Storage uses?

    Storage answers a missing object with **400** and a not_found JSON body
    (`{"statusCode":"404","error":"not_found","message":"Object not found"}`), NOT a bare
    404. A status-only check therefore never matches, and the 400 escapes `raise_for_status`
    as an `HTTPStatusError` — which is exactly how a routine cold-clip align turned into
    hundreds of Sentry errors. Accept both shapes.
    """
    if r.status_code == 404:
        return True
    if r.status_code != 400:
        return False
    try:
        body = r.json()
    except ValueError:
        return False
    if not isinstance(body, dict):
        return False
    if str(body.get("statusCode")) == "404":
        return True
    return "not found" in f"{body.get('error', '')} {body.get('message', '')}".lower().replace("_", " ")


def _require(name: str) -> str:
    v = os.environ.get(name)
    if not v:
        raise StorageError(f"missing required env var: {name}")
    return v


class AlignStorage:
    def __init__(self, url: str | None = None, service_key: str | None = None, bucket: str = config.BUCKET):
        # Accept the app's NEXT_PUBLIC_SUPABASE_URL name as a fallback so the same
        # secret wiring works either way.
        self.url = (url or os.environ.get("SUPABASE_URL") or _require("NEXT_PUBLIC_SUPABASE_URL")).rstrip("/")
        self.key = service_key or _require("SUPABASE_SERVICE_KEY")
        self.bucket = bucket
        self._client = httpx.Client(timeout=60)

    def _headers(self, extra: dict | None = None) -> dict:
        h = {"Authorization": f"Bearer {self.key}", "apikey": self.key}
        if extra:
            h.update(extra)
        return h

    def _object_url(self, path: str) -> str:
        return f"{self.url}/storage/v1/object/{self.bucket}/{path}"

    def get_audio(self, audio_key: str) -> bytes:
        r = self._client.get(self._object_url(f"{audio_key}.m4a"), headers=self._headers())
        if _is_missing(r):
            raise AudioNotFound(f"audio not cached: {audio_key}.m4a")
        # Anything else 4xx/5xx (401/403 bad key, 5xx outage) IS a real failure — let it
        # raise so it reaches Sentry.
        r.raise_for_status()
        return r.content

    def get_pcm16(self, audio_key: str, version: int = config.PCM_ARTIFACT_VERSION) -> bytes | None:
        """Cached 16 kHz mono s16le PCM (the aligner input) for a key, or None on a miss /
        any error — a cache problem must fall back to decoding the m4a, never break alignment."""
        try:
            r = self._client.get(self._object_url(config.pcm_object_key(audio_key, version)), headers=self._headers())
            return r.content if r.status_code == 200 else None
        except httpx.HTTPError as e:
            _log("align.pcm_get_error", error=str(e)[:200], audio_key=audio_key)
            return None

    def put_pcm16(self, audio_key: str, pcm: bytes, version: int = config.PCM_ARTIFACT_VERSION) -> None:
        """Best-effort store of the 16 kHz aligner-input PCM. Never raises (it's an upgrade,
        not on the critical path). Upsert so a concurrent first-write doesn't error."""
        try:
            path = config.pcm_object_key(audio_key, version)
            r = self._client.post(
                self._object_url(path),
                headers=self._headers({"content-type": "application/octet-stream", "x-upsert": "true"}),
                content=pcm,
            )
            if r.status_code >= 300:
                _log("align.pcm_put_failed", status=r.status_code, audio_key=audio_key)
        except httpx.HTTPError as e:
            _log("align.pcm_put_error", error=str(e)[:200], audio_key=audio_key)

    def alignment_exists(self, audio_key: str, offsets_tag: str, version: int = config.ALIGNER_VERSION) -> bool:
        url = self._object_url(config.align_object_key(audio_key, offsets_tag, version))
        r = self._client.head(url, headers=self._headers())
        return r.status_code == 200

    def put_alignment(
        self, audio_key: str, payload: dict, offsets_tag: str, version: int = config.ALIGNER_VERSION
    ) -> str:
        path = config.align_object_key(audio_key, offsets_tag, version)
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        r = self._client.post(
            self._object_url(path),
            headers=self._headers({"content-type": "application/json", "x-upsert": "true"}),
            content=body,
        )
        r.raise_for_status()
        return path

    def put_manifest(self, audio_key: str, speech_text: str, sentence_offsets: list[int]) -> None:
        """Persist the inputs beside the audio so `--backfill` is self-describing.

        Backfill must NOT re-derive sentences (spec §8); this manifest is how a
        later re-align recovers the exact speech_text + offsets it was given.
        """
        path = f"{audio_key}.align.src.json"
        body = json.dumps(
            {"speech_text": speech_text, "sentence_offsets": sentence_offsets},
            separators=(",", ":"),
        ).encode("utf-8")
        r = self._client.post(
            self._object_url(path),
            headers=self._headers({"content-type": "application/json", "x-upsert": "true"}),
            content=body,
        )
        r.raise_for_status()

    def insert_alignment_ready(
        self,
        snippet_id: str,
        seg: int,
        audio_key: str,
        version: int = config.ALIGNER_VERSION,
        sentences: list[dict] | None = None,
        done: bool = True,
        audio_sec: float | None = None,
    ) -> None:
        """Insert the reactive-push row (PostgREST). Best-effort — never raises.

        Carries {snippet_id, seg, key, version} plus, for Phase-2 streaming, the batch
        of sentences finalized so far ({i,start,end} — timestamps only, NO transcript
        text) and `done`/`audio_sec`. `done=false` rows are incremental upgrades the
        client applies in place; the final `done=true` row tells it to refetch the
        canonical object (the Phase-1 behaviour). The app subscribes to this table.

        A plain Phase-1 nudge (no `sentences`, default `done`) inserts ONLY the original
        columns — so it still works on a DB without the Phase-2 migration applied (e.g. a
        preview env pre-merge); the new columns are sent only for streaming rows, which
        legitimately require the migration.
        """
        row: dict = {"snippet_id": snippet_id, "seg": seg, "audio_key": audio_key, "aligner_version": version}
        streaming = sentences is not None or done is False or audio_sec is not None
        if streaming:
            if sentences is not None:
                # Strip the internal `finalized_audio_sec` field — the client only needs timing.
                row["sentences"] = [
                    {"i": s["i"], "start": s.get("start"), "end": s.get("end")} for s in sentences
                ]
            row["done"] = done
            if audio_sec is not None:
                row["audio_sec"] = audio_sec
        try:
            r = self._client.post(
                f"{self.url}/rest/v1/alignment_ready",
                headers=self._headers({"content-type": "application/json", "Prefer": "return=minimal"}),
                content=json.dumps(row),
            )
            if r.status_code >= 300:
                # Table may not exist yet (pre-migration) — log, don't fail the align.
                _log("align.ready_insert_failed", status=r.status_code, snippet_id=snippet_id, seg=seg)
            else:
                _log("align.ready_inserted", snippet_id=snippet_id, seg=seg, audio_key=audio_key, done=done,
                     n_sentences=len(sentences) if sentences else 0)
        except httpx.HTTPError as e:
            _log("align.ready_insert_error", error=str(e)[:200], snippet_id=snippet_id, seg=seg)

    def list_audio_keys(self, limit: int = 1000) -> list[str]:
        """All `{key}.m4a` object names in the bucket -> their `{key}` (for backfill)."""
        keys: list[str] = []
        offset = 0
        while True:
            r = self._client.post(
                f"{self.url}/storage/v1/object/list/{self.bucket}",
                headers=self._headers({"content-type": "application/json"}),
                content=json.dumps({"limit": limit, "offset": offset, "prefix": ""}),
            )
            r.raise_for_status()
            batch = r.json()
            if not batch:
                break
            for obj in batch:
                name = obj.get("name", "")
                if name.endswith(".m4a"):
                    keys.append(name[: -len(".m4a")])
            if len(batch) < limit:
                break
            offset += limit
        return keys
