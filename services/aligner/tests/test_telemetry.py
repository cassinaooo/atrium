import json

from aligner import telemetry
from aligner.service import _sentence_preview


def test_log_emits_structured_json_to_stdout(capsys):
    telemetry.log("align.done", audio_key="abc", rtf=5.0, quality_ok=True)
    line = capsys.readouterr().out.strip()
    rec = json.loads(line)
    assert rec == {"event": "align.done", "audio_key": "abc", "rtf": 5.0, "quality_ok": True}


def test_sentry_attrs_keeps_primitives_drops_none_stringifies_rest():
    attrs = telemetry._sentry_attrs(
        {
            "seg": 3,
            "rtf": 5.0,
            "quality_ok": True,
            "audio_key": "abc",
            "low_conf_from_index": None,  # dropped (Sentry attrs reject null)
            "preview": [{"i": 0, "start": 0.3, "text": "Hi."}],  # stringified
        }
    )
    assert attrs["seg"] == 3
    assert attrs["rtf"] == 5.0
    assert attrs["quality_ok"] is True
    assert attrs["audio_key"] == "abc"
    assert "low_conf_from_index" not in attrs  # None dropped
    assert isinstance(attrs["preview"], str) and "start" in attrs["preview"]  # JSON string


def test_init_telemetry_is_noop_without_dsn(monkeypatch):
    monkeypatch.delenv("SENTRY_DSN", raising=False)
    assert telemetry.init_telemetry() is False


def test_capture_is_safe_when_disabled():
    # No DSN configured → capture must be a silent no-op, never raise.
    telemetry.capture(ValueError("boom"), audio_key="x")


def test_sentence_preview_carries_text_and_start():
    text = "First sentence here. Second sentence here."
    offsets = [0, text.index("Second")]
    sentences = [{"i": 0, "start": 0.3, "end": 1.9, "score": 0.95},
                 {"i": 1, "start": 2.1, "end": 3.8, "score": 0.96}]
    prev = _sentence_preview(text, offsets, sentences)
    assert prev[0] == {"i": 0, "start": 0.3, "text": "First sentence here."}
    assert prev[1]["text"] == "Second sentence here."


def test_sentence_preview_caps_length():
    text = " ".join(f"S{i}." for i in range(20))
    offsets = [text.index(f"S{i}.") for i in range(20)]
    sentences = [{"i": i, "start": float(i), "end": float(i) + 0.5, "score": 0.9} for i in range(20)]
    assert len(_sentence_preview(text, offsets, sentences, cap=8)) == 8
