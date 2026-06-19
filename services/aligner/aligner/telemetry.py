"""Telemetry seam for the aligner — mirrors the app's `src/lib/telemetry.ts`.

ONE place the service emits instrumentation:
  - `log(event, **fields)` → a structured JSON line on stdout (Cloud Run logs) AND
    a Sentry **structured log** (`sentry_sdk.logger.info`, separate quota, queryable
    attributes) when a DSN is configured.
  - `capture(err, **ctx)` → `sentry_sdk.capture_exception` for handled failures
    (unhandled FastAPI route errors are auto-captured by the FastAPI integration).

Everything is gated on `SENTRY_DSN` being set (the operator wires it from Secret
Manager → Cloud Run); with no DSN it's a pure stdout logger. All calls are wrapped
so telemetry can never break the request. PII (transcript text) is allowed for now —
it's logged where it aids debugging alignment quality; to be pruned post-MVP.
"""

import json
import os

try:  # Sentry is optional — the service runs fine (stdout only) without it.
    import sentry_sdk
    from sentry_sdk import logger as _sentry_logger
except ImportError:  # pragma: no cover - only when the dep is absent
    sentry_sdk = None
    _sentry_logger = None

_enabled = False


def init_telemetry() -> bool:
    """Init Sentry if a DSN is configured. Idempotent-ish; returns whether it's on."""
    global _enabled
    dsn = os.environ.get("SENTRY_DSN", "").strip()
    if not dsn or sentry_sdk is None:
        return False
    try:
        sentry_sdk.init(
            dsn=dsn,
            environment=os.environ.get("SENTRY_ENVIRONMENT", "production"),
            # Errors + structured logs only; no trace sampling (the work is a
            # one-shot batch job, not a request graph worth tracing).
            traces_sample_rate=0.0,
            _experiments={"enable_logs": True},
        )
        sentry_sdk.set_tag("service", "aligner")
        _enabled = True
    except Exception:  # pragma: no cover - never let telemetry init break startup
        _enabled = False
    return _enabled


def log(event: str, **fields) -> None:
    """Structured event → stdout (always) + Sentry structured log (if enabled)."""
    print(json.dumps({"event": event, **fields}, default=str), flush=True)
    if _enabled and _sentry_logger is not None:
        try:
            _sentry_logger.info(event, **fields)
        except Exception:  # pragma: no cover
            pass


def capture(error: BaseException, **context) -> None:
    """Report a handled exception to Sentry with extra context."""
    if not (_enabled and sentry_sdk is not None):
        return
    try:
        with sentry_sdk.new_scope() as scope:
            for k, v in context.items():
                scope.set_extra(k, v)
            sentry_sdk.capture_exception(error)
    except Exception:  # pragma: no cover
        pass
