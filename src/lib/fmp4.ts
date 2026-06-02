// Server-only: PCM (Gemini TTS) -> AAC-LC -> FRAGMENTED MP4. Fragmented MP4 with
// AAC is the one audio format that streams on iOS (ManagedMediaSource) AND
// Android (MSE) AND plays in a native <audio> element — so a single artifact
// covers every platform. Encoder is the vendored vo-aacenc WASM (Apache-2.0).
// Must never be imported from client code.

import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { createAacEncoder, AAC_FRAME_SAMPLES, type AacEncoder } from "./aac-encoder";

// Gemini TTS PCM is s16le, 24 kHz, mono.
export const TTS_SAMPLE_RATE = 24000;
export const TTS_CHANNELS = 1;
export const TTS_AAC_BITRATE = 64000;

export const FMP4_MIME = 'audio/mp4; codecs="mp4a.40.2"';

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

// Feed a PCM buffer through the encoder one frame at a time, invoking `onFrame`
// with each raw AAC frame in order. Pads a trailing partial frame with silence.
function encodeFrames(
  pcm: Buffer,
  enc: AacEncoder,
  channels: number,
  onFrame: (aac: Uint8Array) => void
): void {
  const frameSamples = AAC_FRAME_SAMPLES * channels;
  const total = pcm.length >> 1; // int16 count
  const i16 = new Int16Array(pcm.buffer, pcm.byteOffset, total);
  for (let off = 0; off < total; off += frameSamples) {
    let frame: Int16Array;
    if (off + frameSamples <= total) {
      frame = i16.subarray(off, off + frameSamples);
    } else {
      frame = new Int16Array(frameSamples); // zero-padded
      frame.set(i16.subarray(off, total));
    }
    const adts = enc.encodeFrame(frame);
    if (adts) onFrame(stripAdts(adts));
  }
}

// Buffered: encode + mux a whole PCM buffer to a complete fragmented-MP4 file.
// Used for the cache entry and the native/iOS<17.1 buffered+Range response.
export async function pcmToFmp4(pcm: Buffer, opts: FmpOptions = {}): Promise<Buffer> {
  const sampleRate = opts.sampleRate ?? TTS_SAMPLE_RATE;
  const channels = opts.channels ?? TTS_CHANNELS;
  const bitRate = opts.bitRate ?? TTS_AAC_BITRATE;

  const enc = await createAacEncoder({ sampleRate, bitRate, channels });
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    fastStart: "fragmented",
    audio: { codec: "aac", numberOfChannels: channels, sampleRate },
  });
  const description = audioSpecificConfig(sampleRate, channels);
  const frameDurUs = Math.round((AAC_FRAME_SAMPLES / sampleRate) * 1e6);

  try {
    let emitted = 0;
    encodeFrames(pcm, enc, channels, (aac) => {
      muxer.addAudioChunkRaw(
        aac,
        "key",
        emitted * frameDurUs,
        frameDurUs,
        emitted === 0 ? { decoderConfig: { codec: "mp4a.40.2", sampleRate, numberOfChannels: channels, description } } : undefined
      );
      emitted++;
    });
    muxer.finalize();
    return Buffer.from((muxer.target as ArrayBufferTarget).buffer);
  } finally {
    enc.close();
  }
}
