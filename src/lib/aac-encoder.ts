// Server-only AAC-LC encoder backed by the vendored vo-aacenc WASM build
// (Apache-2.0, no native binary — see ./vendor/README.md). Encodes 16-bit PCM
// frames to ADTS AAC, which the fMP4 muxer (./fmp4.ts) repackages for iOS MMS /
// Android MSE streaming. Must never be imported from client code.

import VoAacFactory, { type VoAacModule } from "./vendor/vo-aac.mjs";

// AAC-LC processes 1024 samples per channel per frame.
export const AAC_FRAME_SAMPLES = 1024;

// The compiled module is instantiated once and shared; encoder state is held in
// per-call opaque handles, so concurrent encoders don't interfere.
let modulePromise: Promise<VoAacModule> | null = null;
function loadModule(): Promise<VoAacModule> {
  return (modulePromise ??= VoAacFactory());
}

export interface AacEncoderOptions {
  sampleRate: number;
  bitRate?: number;
  channels?: number;
}

export interface AacEncoder {
  // Encode exactly one frame (AAC_FRAME_SAMPLES * channels int16 samples).
  // Returns the ADTS frame bytes, or null if the encoder emitted nothing for
  // this input yet (priming). Synchronous — safe to interleave across handles.
  encodeFrame(pcm: Int16Array): Uint8Array | null;
  close(): void;
}

export async function createAacEncoder({
  sampleRate,
  bitRate = 64000,
  channels = 1,
}: AacEncoderOptions): Promise<AacEncoder> {
  const m = await loadModule();
  const open = m.cwrap("vo_aac_open", "number", ["number", "number", "number"]);
  const encode = m.cwrap("vo_aac_encode", "number", ["number", "number", "number", "number"]);
  const closeFn = m.cwrap("vo_aac_close", null, ["number"]);

  const handle = open(sampleRate, bitRate, channels);
  if (!handle) throw new Error("vo_aac_open failed");

  const frameSamples = AAC_FRAME_SAMPLES * channels;
  const frameBytes = frameSamples * 2;
  const inPtr = m._malloc(frameBytes);
  const outCap = 8192;
  const outPtr = m._malloc(outCap);
  let closed = false;

  return {
    encodeFrame(pcm: Int16Array): Uint8Array | null {
      if (closed) throw new Error("encoder is closed");
      if (pcm.length !== frameSamples) {
        throw new Error(`frame must be ${frameSamples} samples, got ${pcm.length}`);
      }
      // Re-read HEAP views each call — ALLOW_MEMORY_GROWTH can replace the buffer.
      m.HEAP16.set(pcm, inPtr >> 1);
      const n = encode(handle, inPtr, frameBytes, outPtr, outCap);
      if (n < 0) throw new Error("vo_aac_encode failed");
      // Copy out before the next call reuses the scratch buffer.
      return n > 0 ? m.HEAPU8.slice(outPtr, outPtr + n) : null;
    },
    close() {
      if (closed) return;
      closed = true;
      closeFn(handle);
      m._free(inPtr);
      m._free(outPtr);
    },
  };
}
