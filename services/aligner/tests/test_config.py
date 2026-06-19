"""Alignment cache-key helpers (torch-free)."""

import aligner.config as config


def test_offsets_tag_is_deterministic_and_short():
    assert config.offsets_tag([0, 100, 250]) == config.offsets_tag([0, 100, 250])
    assert len(config.offsets_tag([0, 100, 250])) == 12


def test_offsets_tag_cross_language_vector():
    # CONTRACT with the app's offsetsTag (src/lib/alignment.ts): comma-joined decimal
    # ints → sha256 → first 12 hex chars. Same vector is asserted in the TS unit test;
    # if either side changes the serialization, alignment objects silently stop being
    # found across the app/aligner boundary, so this vector must match byte-for-byte.
    assert config.offsets_tag([0, 100, 250]) == "a0e61c96b517"


def test_offsets_tag_changes_with_partition():
    # The whole point: a different sentence split → a different key → cache bust.
    assert config.offsets_tag([0, 100, 250]) != config.offsets_tag([0, 100, 200, 250])


def test_align_object_key_embeds_version_and_tag():
    tag = config.offsets_tag([0])
    assert config.align_object_key("KEY", tag) == f"KEY.align.v{config.ALIGNER_VERSION}.{tag}.json"
