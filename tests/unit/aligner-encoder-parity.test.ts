import { describe, it, expect } from "vitest";
import { createHash } from "crypto";
import { spawn } from "child_process";
import { existsSync } from "fs";
import { resolve } from "path";
import { pcmToFmp4 } from "@/lib/fmp4";

// CROSS-PROCESS GOLDEN + DRIFT GUARD (colocate-synth-align).
//
// The co-located aligner produces audio by shelling out to the committed encoder bundle
// (services/aligner/encoder/encode.mjs, generated from src/lib/fmp4-encode-cli.ts →
// src/lib/fmp4.ts). For the content-addressed cache to stay coherent, that subprocess
// MUST emit byte-identical fMP4 to Vercel's in-process pcmToFmp4 for the same PCM.
//
// This test runs the bundle as a separate `node` process (exactly the aligner's pattern)
// and asserts byte-equality. It doubles as the DRIFT GUARD: if src/lib/fmp4.ts changes
// without regenerating the bundle (npm run build:aligner-encoder), the two producers
// diverge and this fails — the message points at the fix.

const BUNDLE = resolve(process.cwd(), "services/aligner/encoder/encode.mjs");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function sinePcm(seconds: number, rate = 24000, freq = 440): Buffer {
  const n = Math.floor(seconds * rate);
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * 12000), i * 2);
  }
  return buf;
}

// Run the committed bundle as the aligner would: pipe PCM to stdin (in `chunkSize`-byte
// writes to exercise the streaming path), collect fMP4 from stdout.
function encodeViaBundle(pcm: Buffer, chunkSize = pcm.length): Promise<Buffer> {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [BUNDLE], { stdio: ["pipe", "pipe", "inherit"] });
    const out: Buffer[] = [];
    child.stdout.on("data", (d) => out.push(d));
    child.on("error", rej);
    child.on("close", (code) =>
      code === 0 ? res(Buffer.concat(out)) : rej(new Error(`encode.mjs exited ${code}`))
    );
    for (let off = 0; off < pcm.length; off += chunkSize) {
      child.stdin.write(pcm.subarray(off, off + chunkSize));
    }
    child.stdin.end();
  });
}

describe("aligner encoder bundle parity", () => {
  it("the committed bundle exists (run `npm run build:aligner-encoder` if missing)", () => {
    expect(existsSync(BUNDLE)).toBe(true);
  });

  it("subprocess encode is byte-identical to in-process pcmToFmp4 (drift guard)", async () => {
    const pcm = sinePcm(1.0);
    const inProc = await pcmToFmp4(pcm);
    const viaBundle = await encodeViaBundle(pcm);
    expect(viaBundle.length).toBe(inProc.length);
    expect(sha(viaBundle)).toBe(sha(inProc));
  });

  it("is invariant to stdin chunk boundaries (streaming == buffered)", async () => {
    const pcm = sinePcm(0.7);
    const whole = await encodeViaBundle(pcm);
    const chunked = await encodeViaBundle(pcm, 999); // odd size, splits frames + samples
    expect(sha(chunked)).toBe(sha(whole));
  });
});
