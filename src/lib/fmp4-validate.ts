// Cheap structural check that a buffer is a usable (fragmented) MP4: it carries both an
// `ftyp` and a `moov` box. The TTS cache stores AAC-in-fMP4; a synth that produced no /
// almost-no output (a dropped Gemini stream, a serverless freeze before the init segment,
// a 0-byte upload) leaves a buffer with NO `moov` — which ffmpeg rejects as "moov atom not
// found" (the aligner's batch decode) and which the browser can't play either. Because the
// cache is content-addressed, such a buffer is POISON: every retry re-fetches the same
// broken object and fails identically forever (seen on segs 115/142 in prod). Rejecting it
// at the cache boundary — never STORE one, treat a stored one as a MISS — stops new poison
// and lets a re-synth overwrite (heal) an existing one. Pure box-walk: no ffmpeg/WASM.
//
// NOTE: this targets the OBSERVED failure (moov entirely absent). A buffer that HAS moov
// but lost trailing fragments mid-stream still decodes the fragments it has (ffmpeg doesn't
// raise "moov not found"), so it isn't treated as poison here.

const MIN_FMP4_BYTES = 256; // a real ftyp+moov init segment is larger; below this = broken

export function isValidFmp4(buf: Buffer | Uint8Array | null | undefined): boolean {
  if (!buf || buf.length < MIN_FMP4_BYTES) return false;
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 0;
  let ftyp = false;
  let moov = false;
  // Walk top-level boxes: [uint32 size][4-char type]. Stop once both are seen, at a
  // malformed size, or at end-of-buffer.
  while (off + 8 <= b.length) {
    let size = b.readUInt32BE(off);
    const type = b.toString("latin1", off + 4, off + 8);
    if (type === "ftyp") ftyp = true;
    else if (type === "moov") moov = true;
    if (ftyp && moov) return true;
    if (size === 1) {
      // 64-bit largesize lives in the 8 bytes after the type.
      if (off + 16 > b.length) break;
      size = Number(b.readBigUInt64BE(off + 8));
    } else if (size === 0) {
      break; // box runs to EOF — nothing parseable after it
    }
    if (size < 8 || !Number.isFinite(size)) break; // malformed / garbage
    off += size;
  }
  return ftyp && moov;
}
