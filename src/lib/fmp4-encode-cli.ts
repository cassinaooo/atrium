// Standalone CLI wrapper around the fMP4/AAC encoder (./fmp4.ts), bundled into a
// self-contained Node ESM and shipped INTO the aligner image (services/aligner/encoder/)
// so the co-located aligner can produce BYTE-IDENTICAL audio to Vercel's in-process
// encode. The aligner shells out to it exactly as it already shells out to ffmpeg for
// decode (services/aligner/aligner/audio.py). Single source of truth: this and the
// Vercel path both call createFmp4Streamer, so the bytes match by construction — guarded
// by tests/unit/aligner-encoder-parity.test.ts.
//
// Protocol: read s16le PCM from stdin (streamed, arbitrary chunk boundaries), write
// fragmented-MP4 (AAC-LC) to stdout. Streaming in == fragments out, so the aligner can
// relay them to Vercel live while also buffering the full clip for the cache.
//
// Usage: node encode.mjs [--rate N] [--channels N] [--bitrate N]
//   defaults match Gemini TTS PCM: 24000 Hz, 1 channel, 64000 bps.

import { createFmp4Streamer, TTS_SAMPLE_RATE, TTS_CHANNELS, TTS_AAC_BITRATE } from "./fmp4";

function intArg(flag: string, fallback: number): number {
  const i = process.argv.indexOf(flag);
  if (i < 0) return fallback;
  const v = Number(process.argv[i + 1]);
  if (!Number.isFinite(v) || v <= 0) {
    process.stderr.write(`encode-cli: invalid value for ${flag}\n`);
    process.exit(2);
  }
  return v;
}

async function main(): Promise<void> {
  const sampleRate = intArg("--rate", TTS_SAMPLE_RATE);
  const channels = intArg("--channels", TTS_CHANNELS);
  const bitRate = intArg("--bitrate", TTS_AAC_BITRATE);

  // Gate stdout until the first real PCM arrives. mp4-muxer emits the ftyp/moov init
  // segment EAGERLY (at construction), so a zero-input run would otherwise leak an
  // audio-less container — a SILENT clip. We buffer those init bytes and release them the
  // instant the first PCM chunk lands; if NO input ever arrives we write nothing and exit
  // non-zero, which the relay treats as a 502 → fall back to local synth (HARD #5: never a
  // silent-audio regression). The gate only DELAYS the tiny init segment, so streaming is
  // unaffected and the byte stream is unchanged (guarded by the parity test).
  let pushed = 0;
  let gateOpen = false;
  const held: Buffer[] = [];
  const write = (b: Buffer) => process.stdout.write(b);

  const streamer = await createFmp4Streamer(
    (bytes) => {
      const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (gateOpen) write(buf);
      else held.push(buf);
    },
    { sampleRate, channels, bitRate }
  );

  for await (const chunk of process.stdin) {
    const c = chunk as Buffer;
    if (c.length === 0) continue;
    pushed += c.length;
    streamer.pushPcm(c);
    if (!gateOpen) {
      for (const b of held) write(b); // release the buffered init segment, in order
      held.length = 0;
      gateOpen = true;
    }
  }

  if (pushed === 0) {
    process.stderr.write("encode-cli: no PCM input\n");
    process.exit(3);
  }
  streamer.finish();
}

main().catch((err) => {
  process.stderr.write(`encode-cli: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
