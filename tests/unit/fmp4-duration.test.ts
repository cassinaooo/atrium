import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fmp4DurationSeconds } from "@/lib/fmp4-duration";

// Minimal box builders (size + 4cc + payload).
function box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}
// A `trun` fullbox with version/flags=0 and the given sample_count.
function trun(sampleCount: number): Uint8Array {
  const p = new Uint8Array(8); // version(1)+flags(3) = 0, then sample_count(4)
  new DataView(p.buffer).setUint32(4, sampleCount);
  return box("trun", p);
}
function concat(...arrs: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

const SR = 24000;
const FRAME = 1024;

describe("fmp4DurationSeconds", () => {
  it("sums sample_count across all trun boxes (moof > traf > trun)", () => {
    const f = concat(
      box("ftyp", new Uint8Array(8)),
      box("moof", box("traf", trun(1000))),
      box("moof", box("traf", trun(500)))
    );
    expect(fmp4DurationSeconds(f)).toBeCloseTo((1500 * FRAME) / SR, 6); // 64.0s
  });

  it("walks the box TREE — a 'trun' pattern inside mdat is NOT counted", () => {
    const f = concat(
      box("ftyp", new Uint8Array(4)),
      box("moof", box("traf", trun(240))),
      box("mdat", trun(99999)) // bytes that literally contain 'trun' — must be ignored
    );
    expect(fmp4DurationSeconds(f)).toBeCloseTo((240 * FRAME) / SR, 6);
  });

  it("honors a custom sample rate", () => {
    const f = box("moof", box("traf", trun(480)));
    expect(fmp4DurationSeconds(f, 48000)).toBeCloseTo((480 * FRAME) / 48000, 6);
  });

  it("returns 0 on too-short / garbage input", () => {
    expect(fmp4DurationSeconds(new Uint8Array([1, 2, 3]))).toBe(0);
    expect(fmp4DurationSeconds(new Uint8Array(0))).toBe(0);
  });

  // GROUND TRUTH: the byte-parser must agree with a REAL decoded clip's true
  // length — that's what makes the header trustworthy. silence.m4a is a real
  // pipeline-encoded fMP4 (24kHz AAC-LC); Chromium's OfflineAudioContext decodes
  // it to AudioBuffer.duration = 0.51s (see scripts/audio-boundaries.mjs). The
  // box-tree parse must land on that — NOT a buffering-progress guess. If this
  // drifts, sentence-seek targets drift with it.
  it("agrees with the real decoded duration of a pipeline-encoded clip (0.51s)", () => {
    const path = fileURLToPath(
      new URL("../integration/ui/fixtures/silence.m4a", import.meta.url)
    );
    const bytes = new Uint8Array(readFileSync(path));
    expect(fmp4DurationSeconds(bytes)).toBeCloseTo(0.51, 1);
  });
});
