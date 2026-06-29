// Authors a preview card per Atrium icon into .design-sync/previews/<Name>.tsx.
// The icon family is uniform (a <svg> sized/colored via className + currentColor),
// so the cards are generated deterministically for consistency. Re-run after the
// icon set changes:  node .design-sync/gen-previews.mjs
// These files are AUTHORED previews (no generated marker) — the converter never
// touches .design-sync/previews/.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repo = dirname(here);
const icons = [...readFileSync(join(repo, 'src/components/atrium-icons.tsx'), 'utf8')
  .matchAll(/export const ([A-Z][A-Za-z0-9]*)\s*=/g)].map((m) => m[1]);

const outDir = join(here, 'previews');
mkdirSync(outDir, { recursive: true });

const tpl = (name) => `// Authored preview for the Atrium ${name} icon.
import { ${name} } from "reader-app";

// The Atrium icon is a 24×24 line/fill glyph that takes its size from a class and
// its colour from \`currentColor\` (it inherits the surrounding text colour). Cards
// render against warm paper with graphite ink and the single bronze accent.
const stage = {
  display: "flex",
  alignItems: "center",
  gap: "28px",
  padding: "28px",
  background: "var(--paper)",
  color: "var(--ink)",
};

// Canonical use: the glyph at the app's standard 24px, in ink.
export function Default() {
  return (
    <div style={stage}>
      <style>{\`.ic-d{width:24px;height:24px}\`}</style>
      <${name} className="ic-d" />
    </div>
  );
}

// The size ramp (16 / 20 / 24 / 32) plus the bronze accent treatment.
export function Sizes() {
  return (
    <div style={stage}>
      <style>{\`.ic-16{width:16px;height:16px}.ic-20{width:20px;height:20px}.ic-24{width:24px;height:24px}.ic-32{width:32px;height:32px}.ic-acc{color:var(--accent)}\`}</style>
      <${name} className="ic-16" />
      <${name} className="ic-20" />
      <${name} className="ic-24" />
      <${name} className="ic-32" />
      <${name} className="ic-32 ic-acc" />
    </div>
  );
}
`;

for (const name of icons) writeFileSync(join(outDir, `${name}.tsx`), tpl(name));
console.log(`wrote ${icons.length} authored previews to .design-sync/previews/`);
