// Build a LONGER silent test clip from the canonical 0.51s fixture by
// replicating its single fMP4 fragment (silence.m4a: ftyp + moov + one
// moof/mdat + mfra). The specs that assert on a *playing* clip (passage-sr:
// focus-pauses / toggle / re-anchor) need several seconds of real playback —
// the 0.51s fixture ends before any interaction can be observed.
//
// Works because the fragment is self-contained (tfhd default-base-is-moof, so
// trun data offsets are moof-relative): each copy only needs its
// mfhd.sequence_number bumped and its tfdt.baseMediaDecodeTime advanced by the
// fragment's total sample duration. mfra (random-access index) is dropped —
// MSE and the native element don't need it.
//
//   node scripts/extend-silence-fixture.mjs [copies] [outPath]
//
// Default: tests/integration/ui/fixtures/silence-20s.m4a, 40 copies ≈ 20.5s @
// the fixture's 24kHz timescale. Also generates public/sr-hold.m4a (2 copies
// ≈ 1.02s) — the inter-paragraph HOLD the gapless engine appends between
// clips so the SR cursor-follow tick is spoken into silence.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, "../tests/integration/ui/fixtures/silence.m4a");
const out = process.argv[3]
  ? path.resolve(process.argv[3])
  : path.resolve(here, "../tests/integration/ui/fixtures/silence-20s.m4a");
const copies = Number(process.argv[2] ?? 40);

const data = fs.readFileSync(src);

// Top-level box walk.
const boxes = [];
for (let pos = 0; pos < data.length; ) {
  const size = data.readUInt32BE(pos);
  const type = data.toString("latin1", pos + 4, pos + 8);
  boxes.push({ type, pos, size });
  pos += size;
}
const box = (t) => boxes.find((b) => b.type === t);
const ftyp = box("ftyp");
const moov = box("moov");
const moof = box("moof");
const mdat = box("mdat");
if (!ftyp || !moov || !moof || !mdat) throw new Error("unexpected box layout");

const fragment = data.subarray(moof.pos, mdat.pos + mdat.size);

// Locate mfhd.sequence_number and tfdt.baseMediaDecodeTime inside the fragment.
const mfhdAt = fragment.indexOf(Buffer.from("mfhd", "latin1"));
const seqAt = mfhdAt + 8; // 'mfhd' + version/flags → u32 sequence_number
const tfdtAt = fragment.indexOf(Buffer.from("tfdt", "latin1"));
const tfdtVersion = fragment[tfdtAt + 4];

// Total sample duration of the fragment (sum of trun sample durations, or
// count × tfhd default-sample-duration).
function fragmentDuration(frag) {
  const tfhdAt = frag.indexOf(Buffer.from("tfhd", "latin1"));
  const tfhdFlags = frag.readUIntBE(tfhdAt + 5, 3);
  let p = tfhdAt + 8 + 4; // version/flags + track_id
  if (tfhdFlags & 0x1) p += 8;
  if (tfhdFlags & 0x2) p += 4;
  const defaultDur = tfhdFlags & 0x8 ? frag.readUInt32BE(p) : null;

  const trunAt = frag.indexOf(Buffer.from("trun", "latin1"));
  const trunFlags = frag.readUIntBE(trunAt + 5, 3);
  const count = frag.readUInt32BE(trunAt + 8);
  let q = trunAt + 12;
  if (trunFlags & 0x1) q += 4;
  if (trunFlags & 0x4) q += 4;
  let total = 0;
  for (let s = 0; s < count; s++) {
    if (trunFlags & 0x100) {
      total += frag.readUInt32BE(q);
      q += 4;
    } else {
      total += defaultDur ?? 0;
    }
    if (trunFlags & 0x200) q += 4;
    if (trunFlags & 0x400) q += 4;
    if (trunFlags & 0x800) q += 4;
  }
  return total;
}
const fragDur = fragmentDuration(fragment);

const parts = [data.subarray(ftyp.pos, ftyp.pos + ftyp.size), data.subarray(moov.pos, moov.pos + moov.size)];
for (let k = 0; k < copies; k++) {
  const frag = Buffer.from(fragment);
  frag.writeUInt32BE(k + 1, seqAt);
  const base = BigInt(k) * BigInt(fragDur);
  if (tfdtVersion === 1) frag.writeBigUInt64BE(base, tfdtAt + 8);
  else frag.writeUInt32BE(Number(base), tfdtAt + 8);
  parts.push(frag);
}
fs.writeFileSync(out, Buffer.concat(parts));
console.log(`wrote ${out}: ${copies} fragments × ${fragDur} units`);
