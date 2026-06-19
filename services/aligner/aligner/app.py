"""HTTP surface for the aligner (Cloud Run).

Invocation is authenticated by Cloud Run IAM: Vercel calls with a Google ID token
and the service is deployed with `--no-allow-unauthenticated`, so Cloud Run's
front end rejects un-IAM'd callers BEFORE the request reaches this app. We don't
re-verify the token here (Cloud Run already did); we just do the work.
"""

import os

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from . import config
from .model import warm
from .service import align_key, backfill
from .storage import AlignStorage

app = FastAPI(title="reader-app aligner", version=str(config.ALIGNER_VERSION))

# One storage client + warm model per process.
_storage: AlignStorage | None = None


def _store() -> AlignStorage:
    global _storage
    if _storage is None:
        _storage = AlignStorage()
    return _storage


@app.on_event("startup")
def _startup() -> None:
    # Pre-load weights unless explicitly skipped (tests set ALIGNER_SKIP_WARM=1).
    if os.environ.get("ALIGNER_SKIP_WARM") != "1":
        warm()


class AlignRequest(BaseModel):
    audio_key: str = Field(..., description="sha256 audio content hash (no extension)")
    speech_text: str
    sentence_offsets: list[int]
    snippet_id: str | None = None
    seg: int | None = None
    force: bool = False


@app.get("/healthz")
def healthz() -> dict:
    return {"ok": True, "aligner_version": config.ALIGNER_VERSION}


@app.post("/align")
def align(req: AlignRequest) -> dict:
    try:
        return align_key(
            _store(),
            req.audio_key,
            req.speech_text,
            req.sentence_offsets,
            force=req.force,
            snippet_id=req.snippet_id,
            seg=req.seg,
        )
    except ValueError as e:
        # Transcript/audio mismatch, caps, empty text — client falls back to estimate.
        raise HTTPException(status_code=422, detail=str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/align/batch")
def align_batch(force: bool = False) -> dict:
    backfill(_store(), force=force)
    return {"ok": True}
