import { describe, it, expect } from "vitest";
import { isValidFmp4 } from "@/lib/fmp4-validate";

// One MP4 box: [uint32 size][4-char type][payload zeros].
function box(type: string, payloadLen = 0): Buffer {
  const b = Buffer.alloc(8 + payloadLen);
  b.writeUInt32BE(8 + payloadLen, 0);
  b.write(type, 4, "latin1");
  return b;
}
const ftyp = box("ftyp", 24);
const moov = box("moov", 320); // big enough that ftyp+moov clears the 256-byte floor
const mdat = box("mdat", 200);

describe("isValidFmp4", () => {
  it("accepts a buffer with ftyp + moov (a real init segment)", () => {
    expect(isValidFmp4(Buffer.concat([ftyp, moov, mdat]))).toBe(true);
  });

  it("is order-independent (moov before ftyp still valid)", () => {
    expect(isValidFmp4(Buffer.concat([moov, ftyp, mdat]))).toBe(true);
  });

  it("REJECTS a buffer with NO moov box — the 'moov atom not found' poison", () => {
    // ftyp + a large non-moov box, well over the size floor, but no moov.
    expect(isValidFmp4(Buffer.concat([ftyp, box("free", 400), mdat]))).toBe(false);
  });

  it("rejects a too-small buffer (truncated before the init segment)", () => {
    expect(isValidFmp4(Buffer.concat([ftyp, box("moov", 8)]))).toBe(false); // < 256 bytes
    expect(isValidFmp4(Buffer.alloc(100))).toBe(false);
  });

  it("rejects null / empty", () => {
    expect(isValidFmp4(null)).toBe(false);
    expect(isValidFmp4(undefined)).toBe(false);
    expect(isValidFmp4(Buffer.alloc(0))).toBe(false);
  });

  it("rejects garbage (huge/zero box sizes can't loop forever)", () => {
    const garbage = Buffer.alloc(300, 0xff); // first box size reads as ~4G → walks off the end
    expect(isValidFmp4(garbage)).toBe(false);
    const zeros = Buffer.alloc(300, 0x00); // size 0 → box-to-EOF, no type match
    expect(isValidFmp4(zeros)).toBe(false);
  });

  it("accepts a Uint8Array view, not just Buffer", () => {
    const u8 = new Uint8Array(Buffer.concat([ftyp, moov]));
    expect(isValidFmp4(u8)).toBe(true);
  });
});
