// Server-only: PCM (Gemini TTS) -> AAC-LC -> FRAGMENTED MP4. Fragmented MP4 with
// AAC is the one audio format that streams on iOS (ManagedMediaSource) AND
// Android (MSE) AND plays in a native <audio> element — so a single artifact
// covers every platform. Encoder is the vendored vo-aacenc WASM (Apache-2.0).
// Must never be imported from client code.

import { Muxer, StreamTarget } from "mp4-muxer";
import { createAacEncoder, AAC_FRAME_SAMPLES, type AacEncoder } from "./aac-encoder";

// Gemini TTS PCM is s16le, 24 kHz, mono.
export const TTS_SAMPLE_RATE = 24000;
export const TTS_CHANNELS = 1;
export const TTS_AAC_BITRATE = 64000;

export const FMP4_MIME = 'audio/mp4; codecs="mp4a.40.2"';

// Fixed creation_time so the encoder is a DETERMINISTIC function of its PCM input.
// mp4-muxer otherwise stamps Date.now() (floored to seconds) into mvhd/tkhd/mdhd, which
// makes the bytes vary by WHEN they were encoded. No decoder reads creation_time, so
// pinning it is functionally inert — but it's what lets the content-addressed audio
// cache be reproducible AND lets a second encoder (the co-located aligner) emit
// byte-identical fMP4 for the same clip. Guarded by tests/unit/fmp4-deterministic.test.ts.
// 2001-09-09T01:46:40Z — an arbitrary fixed instant; the exact value is irrelevant, only
// that it never changes (it's part of the byte-for-byte contract the aligner must match).
const FIXED_CREATION_EPOCH_MS = 1_000_000_000_000;

// Run `fn` with Date.now() pinned to the fixed epoch. mp4-muxer reads Date.now() exactly
// once, synchronously, in the Muxer constructor — so we only need to wrap construction,
// and the single-threaded event loop guarantees nothing else observes the stub (no await
// inside the window). Restored in `finally` even if construction throws.
function withPinnedCreationTime<T>(fn: () => T): T {
  const realNow = Date.now;
  Date.now = () => FIXED_CREATION_EPOCH_MS;
  try {
    return fn();
  } finally {
    Date.now = realNow;
  }
}

const ADTS_FREQ = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

// AudioSpecificConfig for AAC-LC (object type 2) — goes in the mp4 esds box so a
// decoder can configure itself without ADTS headers.
export function audioSpecificConfig(sampleRate: number, channels: number): Uint8Array {
  const freqIdx = ADTS_FREQ.indexOf(sampleRate);
  if (freqIdx < 0) throw new Error(`unsupported sample rate ${sampleRate}`);
  const aot = 2; // AAC-LC
  return new Uint8Array([(aot << 3) | (freqIdx >> 1), ((freqIdx & 1) << 7) | (channels << 3)]);
}

// Strip the ADTS header (7 or 9 bytes) the encoder emits, leaving the raw AAC
// frame the mp4 sample table wants.
function stripAdts(frame: Uint8Array): Uint8Array {
  if (frame[0] === 0xff && (frame[1] & 0xf0) === 0xf0) {
    return frame.subarray(frame[1] & 0x01 ? 7 : 9);
  }
  return frame;
}

export interface FmpOptions {
  sampleRate?: number;
  channels?: number;
  bitRate?: number;
}

export interface Fmp4Streamer {
  // Feed an arbitrary PCM (s16le) chunk; complete AAC frames are encoded and
  // muxed, emitting fragments via the onChunk callback. Remainder bytes (incl. a
  // possible odd byte across chunk boundaries) are buffered for the next call.
  pushPcm(pcm: Buffer): void;
  // Flush the trailing partial frame (zero-padded) and finalize the mp4.
  finish(): void;
}

// Core PCM -> fragmented-MP4 streamer. `onChunk` receives mp4 bytes in order
// (fragmented mode writes strictly forward, so concatenation == the full file).
export async function createFmp4Streamer(
  onChunk: (bytes: Uint8Array) => void,
  opts: FmpOptions = {}
): Promise<Fmp4Streamer> {
  const sampleRate = opts.sampleRate ?? TTS_SAMPLE_RATE;
  const channels = opts.channels ?? TTS_CHANNELS;
  const bitRate = opts.bitRate ?? TTS_AAC_BITRATE;

  const enc: AacEncoder = await createAacEncoder({ sampleRate, bitRate, channels });
  // Construct under the pinned clock so creation_time is fixed (deterministic output).
  const muxer = withPinnedCreationTime(
    () =>
      new Muxer({
        // mp4-muxer requires onData to accept (data, position); fragmented mode
        // writes strictly forward, so we can ignore position and just append.
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        target: new StreamTarget({ onData: (data, position) => onChunk(data) }),
        fastStart: "fragmented",
        audio: { codec: "aac", numberOfChannels: channels, sampleRate },
      })
  );
  const description = audioSpecificConfig(sampleRate, channels);
  const frameDurUs = Math.round((AAC_FRAME_SAMPLES / sampleRate) * 1e6);
  const frameBytes = AAC_FRAME_SAMPLES * channels * 2;

  let emitted = 0;
  let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0); // bytes not yet a full frame

  const encodeFrame = (frameBuf: Buffer) => {
    // Copy into a fresh aligned buffer (a subarray may have an odd byteOffset).
    const aligned = new Uint8Array(frameBytes);
    aligned.set(frameBuf.subarray(0, Math.min(frameBuf.length, frameBytes)));
    const samples = new Int16Array(aligned.buffer);
    const adts = enc.encodeFrame(samples);
    if (!adts) return;
    muxer.addAudioChunkRaw(
      stripAdts(adts),
      "key",
      emitted * frameDurUs,
      frameDurUs,
      emitted === 0
        ? { decoderConfig: { codec: "mp4a.40.2", sampleRate, numberOfChannels: channels, description } }
        : undefined
    );
    emitted++;
  };

  return {
    pushPcm(pcm: Buffer) {
      pending = pending.length ? Buffer.concat([pending, pcm]) : pcm;
      let off = 0;
      while (off + frameBytes <= pending.length) {
        encodeFrame(pending.subarray(off, off + frameBytes));
        off += frameBytes;
      }
      // Keep the remainder; copy so we don't pin the (possibly large) parent.
      pending = off ? Buffer.from(pending.subarray(off)) : pending;
    },
    finish() {
      if (pending.length > 0) encodeFrame(pending); // zero-padded final frame
      enc.close();
      muxer.finalize();
    },
  };
}

// Buffered: encode + mux a whole PCM buffer to a complete fragmented-MP4 file.
// Used for the native/iOS<17.1 buffered+Range response and the cache entry.
export async function pcmToFmp4(pcm: Buffer, opts: FmpOptions = {}): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  const streamer = await createFmp4Streamer((b) => chunks.push(b), opts);
  streamer.pushPcm(pcm);
  streamer.finish();
  return Buffer.concat(chunks);
}
