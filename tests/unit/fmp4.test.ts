import { describe, it, expect } from "vitest";
import { audioSpecificConfig, pcmToFmp4, FMP4_MIME } from "@/lib/fmp4";

// Build N seconds of s16le mono sine PCM at the given rate.
function sinePcm(seconds: number, rate = 24000, freq = 440): Buffer {
  const n = Math.floor(seconds * rate);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000), i * 2);
  return buf;
}

describe("audioSpecificConfig", () => {
  it("encodes AAC-LC 24kHz mono", () => {
    expect(Array.from(audioSpecificConfig(24000, 1))).toEqual([0x13, 0x08]);
  });
  it("encodes AAC-LC 48kHz stereo", () => {
    // AOT=2, freqIdx=3 (48000), chan=2 -> b1=(2<<3)|(3>>1)=0x11, b2=((3&1)<<7)|(2<<3)=0x90
    expect(Array.from(audioSpecificConfig(48000, 2))).toEqual([0x11, 0x90]);
  });
  it("rejects an unsupported rate", () => {
    expect(() => audioSpecificConfig(12345, 1)).toThrow();
  });
});

describe("pcmToFmp4", () => {
  it("produces a fragmented MP4 (ftyp/moov/moof/mdat) from PCM", async () => {
    const out = await pcmToFmp4(sinePcm(0.5));
    expect(out.length).toBeGreaterThan(200);
    const s = out.toString("latin1");
    expect(s.includes("ftyp")).toBe(true);
    expect(s.includes("moov")).toBe(true); // init segment
    expect(s.includes("moof")).toBe(true); // fragment
    expect(s.includes("mdat")).toBe(true); // media data
    // AAC compresses hard vs the 24KB of raw PCM.
    expect(out.length).toBeLessThan(sinePcm(0.5).length);
  });

  it("exposes the MSE/MMS mime", () => {
    expect(FMP4_MIME).toBe('audio/mp4; codecs="mp4a.40.2"');
  });
});
