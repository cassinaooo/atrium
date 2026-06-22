import { describe, it, expect, vi, afterEach } from "vitest";
import { createHash } from "crypto";
import { pcmToFmp4 } from "@/lib/fmp4";

// GOLDEN-BYTES CONTRACT (colocate-synth-align de-risk).
//
// The audio cache is content-addressed on clipKey = hash(spokenText, voice, format)
// — NOT on the bytes. The forced alignment is computed against the DECODED audio, so
// whichever service synthesizes a clip (Vercel WASM fallback OR the co-located
// aligner) must emit byte-identical fMP4/AAC for the same PCM. That is only possible
// if the encoder is a DETERMINISTIC function of its input.
//
// mp4-muxer stamps Date.now() into the mvhd/tkhd/mdhd creation_time, so without a pin
// two encodes of the same PCM differ (cosmetically — no decoder reads creation_time).
// fmp4.ts pins it to a fixed epoch; this test is the regression guard that the encoder
// is reproducible, which is the foundation of the aligner-encoder byte-match de-risk.

function sinePcm(seconds: number, rate = 24000, freq = 440): Buffer {
  const n = Math.floor(seconds * rate);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000), i * 2);
  }
  return buf;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// Encode the same PCM while pretending the wall clock reads `epochMs`. mp4-muxer
// floors Date.now()/1000 into creation_time once, in its constructor, so this is the
// ONLY ambient input to the output bytes — stubbing it lets us prove the output is
// (or isn't) a pure function of the PCM, independent of WHEN/WHERE it ran.
async function encodeAt(pcm: Buffer, epochMs: number): Promise<Buffer> {
  const spy = vi.spyOn(Date, "now").mockReturnValue(epochMs);
  try {
    return await pcmToFmp4(pcm);
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => vi.restoreAllMocks());

describe("pcmToFmp4 determinism (golden-bytes contract)", () => {
  // The make-or-break invariant: identical PCM encoded at DIFFERENT wall-clock seconds
  // (i.e. on Vercel now vs. the aligner later) must yield byte-identical fMP4. Without a
  // creation_time pin this fails — the two differ in mvhd/tkhd/mdhd creation_time only.
  it("is independent of the wall clock (cross-service byte-match)", async () => {
    const pcm = sinePcm(0.5);
    const a = await encodeAt(pcm, 1_000_000_000_000); // 2001-09-09
    const b = await encodeAt(pcm, 1_700_000_000_000); // 2023-11-14, a different second
    expect(a.length).toBe(b.length);
    expect(sha(a)).toBe(sha(b));
  });

  it("is a pure function of the PCM sample values", async () => {
    // Fresh buffers, same contents, same stubbed clock → identical hash.
    const a = await encodeAt(sinePcm(0.3), 1_700_000_000_000);
    const b = await encodeAt(sinePcm(0.3), 1_700_000_000_000);
    expect(sha(a)).toBe(sha(b));
  });
});
