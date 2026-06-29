// Authored preview for the Atrium ArchiveDown icon.
import { ArchiveDown } from "reader-app";

// The Atrium icon is a 24×24 line/fill glyph that takes its size from a class and
// its colour from `currentColor` (it inherits the surrounding text colour). Cards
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
      <style>{`.ic-d{width:24px;height:24px}`}</style>
      <ArchiveDown className="ic-d" />
    </div>
  );
}

// The size ramp (16 / 20 / 24 / 32) plus the bronze accent treatment.
export function Sizes() {
  return (
    <div style={stage}>
      <style>{`.ic-16{width:16px;height:16px}.ic-20{width:20px;height:20px}.ic-24{width:24px;height:24px}.ic-32{width:32px;height:32px}.ic-acc{color:var(--accent)}`}</style>
      <ArchiveDown className="ic-16" />
      <ArchiveDown className="ic-20" />
      <ArchiveDown className="ic-24" />
      <ArchiveDown className="ic-32" />
      <ArchiveDown className="ic-32 ic-acc" />
    </div>
  );
}
