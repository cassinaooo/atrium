import { describe, it, expect } from "vitest";
import { offsetsTag, alignObjectKey, ALIGNER_VERSION } from "@/lib/alignment";

// The alignment object key embeds a hash of the sentence PARTITION (offsets), so a
// re-chunk of the SAME audio (same audio key) misses the stale folding and re-aligns
// instead of serving wrong per-sentence times. These guard the key construction AND
// the byte-for-byte contract with the Python aligner (config.offsets_tag).
describe("offsetsTag", () => {
  it("is deterministic and 12 hex chars", () => {
    expect(offsetsTag([0, 100, 250])).toBe(offsetsTag([0, 100, 250]));
    expect(offsetsTag([0, 100, 250])).toMatch(/^[0-9a-f]{12}$/);
  });

  it("matches the cross-language vector (must equal services/aligner config.offsets_tag)", () => {
    // Same vector is asserted in services/aligner/tests/test_config.py. If either
    // side changes the serialization (comma-joined decimal ints → sha256 → 12 hex),
    // alignment objects silently stop being found across the app/aligner boundary.
    expect(offsetsTag([0, 100, 250])).toBe("a0e61c96b517");
  });

  it("changes when the partition changes (the whole point — cache bust)", () => {
    expect(offsetsTag([0, 100, 250])).not.toBe(offsetsTag([0, 100, 200, 250]));
  });
});

describe("alignObjectKey", () => {
  it("embeds the version and the offsets tag", () => {
    const tag = offsetsTag([0]);
    expect(alignObjectKey("KEY", tag)).toBe(`KEY.align.v${ALIGNER_VERSION}.${tag}.json`);
  });
});
