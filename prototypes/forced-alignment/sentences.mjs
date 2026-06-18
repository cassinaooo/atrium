// Emit the app's exact sentence boundaries (Intl.Segmenter, granularity:sentence)
// over the one-paragraph spoken text — same segmentation src/lib/sentence-split.ts uses.
import fs from "fs";
const t = fs.readFileSync("/home/claude/fa-bench/spoken.txt", "utf8");
const seg = new Intl.Segmenter(undefined, { granularity: "sentence" });
const out = [];
for (const part of seg.segment(t)) {
  const s = part.segment;
  if (s.trim()) out.push({ start: part.index, text: s.trim() });
}
fs.writeFileSync("/home/claude/fa-bench/sentences.json", JSON.stringify(out, null, 2));
console.log("sentences:", out.length);
out.forEach((s, i) => console.log(i, JSON.stringify(s.text.slice(0, 70))));
