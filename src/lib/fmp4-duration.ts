// Exact duration (seconds) of a fragmented MP4 we generated (AAC-LC, single
// track): walk the box tree and sum `sample_count` across every `trun` box — each
// MP4 sample is one AAC access unit (AAC_FRAME_SAMPLES PCM samples) — then divide
// by the sample rate. Pure (no WASM/DOM), so it's safe in the serving layer and
// the no-jsdom rule is unaffected. The gapless engine otherwise has to GUESS a
// clip's length from buffering progress, which lands seeks in the wrong place
// (the duration can read far short of the truth) — so the route ships this value
// in an `X-Audio-Duration` header and the engine trusts it. Returns 0 if it can't
// parse (caller treats 0 as "unknown" and falls back to the estimate).

const AAC_FRAME_SAMPLES = 1024; // PCM samples per AAC-LC frame (matches aac-encoder)
const TTS_SAMPLE_RATE = 24000; // our TTS fMP4 sample rate (matches fmp4.ts)

export function fmp4DurationSeconds(buf: Uint8Array, sampleRate = TTS_SAMPLE_RATE): number {
  if (!buf || buf.byteLength < 8) return 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const u32 = (p: number) => view.getUint32(p);
  let frames = 0;

  const walk = (start: number, end: number, depth: number): void => {
    let p = start;
    while (p + 8 <= end) {
      let size = u32(p);
      const type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
      let header = 8;
      if (size === 1) {
        // 64-bit largesize
        size = u32(p + 8) * 2 ** 32 + u32(p + 12);
        header = 16;
      } else if (size === 0) {
        size = end - p; // box extends to the end
      }
      if (size < 8 || p + size > end) break; // malformed — stop this level
      if (type === "moof" || type === "traf") {
        if (depth < 4) walk(p + header, p + size, depth + 1);
      } else if (type === "trun") {
        // fullbox: version(1) + flags(3), then sample_count(4)
        if (p + 16 <= end) frames += u32(p + 12);
      }
      p += size;
    }
  };

  walk(0, buf.byteLength, 0);
  return (frames * AAC_FRAME_SAMPLES) / sampleRate;
}
