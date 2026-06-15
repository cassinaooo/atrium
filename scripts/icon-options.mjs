// Renders Collection-icon candidates to a PNG for review.
// node scripts/icon-options.mjs
import { chromium } from "playwright";
import { mkdirSync } from "fs";

const ACCENT = "#8c631c";
const PAPER = "#ece5d6";
const SURFACE = "#f6f1e5";
const INK = "#262219";

// each: [name, note, innerSVG] — drawn in the nav line style (stroke 1.5)
const cands = [
  ["Shelf (current)", "books on a shelf — a bit literal/cramped at 20px",
    `<path d="M4 5h6.5a1.5 1.5 0 0 1 1.5 1.5V19"/><path d="M20 5h-6.5A1.5 1.5 0 0 0 12 6.5V19"/><path d="M4 19h16"/>`],
  ["Stacked cards", "a stack of saved items (type-agnostic)",
    `<rect x="4" y="8" width="13" height="11" rx="1.5"/><path d="M7.5 8V6.5A1.5 1.5 0 0 1 9 5h9.5A1.5 1.5 0 0 1 20 6.5V16"/>`],
  ["Book stack", "a pile of books — reading library",
    `<rect x="4" y="5" width="16" height="4" rx="1"/><rect x="4" y="10" width="16" height="4" rx="1"/><rect x="4" y="15" width="16" height="4" rx="1"/><path d="M7 5v4M16 10v4M9 15v4"/>`],
  ["Bookmark", "saved-to-read; clean + iconic",
    `<path d="M7 4h10a1 1 0 0 1 1 1v15l-6-4-6 4V5a1 1 0 0 1 1-1z"/>`],
  ["Open book", "reading, classic",
    `<path d="M12 6.5C10.5 5.3 8.2 4.6 6 4.6c-.9 0-1.5.3-1.5 1v11.8c0 .5.5.9 1 .9 2-.2 4.2.4 6 1.6 1.8-1.2 4-1.8 6-1.6.6 0 1-.4 1-.9V5.6c0-.7-.6-1-1.5-1-2.2 0-4.5.7-6 1.9z"/><path d="M12 6.5v11.8"/>`],
  ["Reading list", "a list of saved things",
    `<path d="M9 7h10M9 12h10M9 17h7"/><circle cx="5.5" cy="7" r="1.1"/><circle cx="5.5" cy="12" r="1.1"/><circle cx="5.5" cy="17" r="1.1"/>`],
  ["Layers", "a collection / stack, abstract",
    `<path d="M12 4 4 8l8 4 8-4-8-4z"/><path d="M4 12l8 4 8-4"/><path d="M4 16l8 4 8-4"/>`],
  ["Grid", "a gallery of items",
    `<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>`],
  ["Headphones + page", "leans into listen-first",
    `<rect x="6.5" y="3.5" width="11" height="17" rx="1.2"/><path d="M9.5 14a2.5 2.5 0 0 1 5 0"/><rect x="9" y="13.8" width="1.5" height="3.2" rx="0.6"/><rect x="13.5" y="13.8" width="1.5" height="3.2" rx="0.6"/>`],
  ["Cards fan", "a fanned collection",
    `<rect x="7" y="6" width="10" height="13" rx="1.5" transform="rotate(-8 12 12)"/><rect x="7" y="6" width="10" height="13" rx="1.5" transform="rotate(8 12 12)"/>`],
  ["Bookmarked list", "list + a saved marker",
    `<path d="M4 6h9M4 11h9M4 16h6"/><path d="M16 4h3a1 1 0 0 1 1 1v8l-2.5-1.7L15 13V5a1 1 0 0 1 1-1z"/>`],
];

const cell = (name, note, svg, i) => `
  <div class="cell">
    <div class="row">
      <span class="big">${wrap(svg, 34)}</span>
      <span class="navbox">${wrap(svg, 20)}<em>Collection</em></span>
    </div>
    <div class="name">${String.fromCharCode(65 + i)}. ${name}</div>
    <div class="note">${note}</div>
  </div>`;

const wrap = (inner, size) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${ACCENT}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

const html = `<!doctype html><html><head><meta charset="utf8"><style>
  *{box-sizing:border-box;margin:0;font-family:Inter,system-ui,sans-serif}
  body{background:${PAPER};padding:22px;color:${INK}}
  h1{font-size:17px;font-weight:700;margin-bottom:4px}
  p.sub{font-size:12px;color:#8b8170;margin-bottom:18px}
  .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
  .cell{background:${SURFACE};border:1px solid #c8bda3;padding:14px}
  .row{display:flex;align-items:center;gap:16px;margin-bottom:10px}
  .big{display:grid;place-items:center;width:48px;height:48px;border:1px solid #c8bda3;background:${PAPER}}
  .navbox{display:flex;flex-direction:column;align-items:center;gap:3px;color:#8b8170;font-size:9px;letter-spacing:.08em;text-transform:uppercase}
  .navbox em{font-style:normal}
  .name{font-size:13px;font-weight:600}
  .note{font-size:11.5px;color:#8b8170;margin-top:2px}
</style></head><body>
  <h1>Collection — icon candidates</h1>
  <p class="sub">Each shown large + at real nav size (20px). Accent ${ACCENT}.</p>
  <div class="grid">${cands.map(([n, note, s], i) => cell(n, note, s, i)).join("")}</div>
</body></html>`;

mkdirSync("docs/atrium-v2", { recursive: true });
const b = await chromium.launch();
const p = await b.newContext({ viewport: { width: 720, height: 1000 }, deviceScaleFactor: 2 }).then((c) => c.newPage());
await p.setContent(html, { waitUntil: "networkidle" });
await p.waitForTimeout(200);
const h = await p.evaluate(() => document.body.scrollHeight);
await p.setViewportSize({ width: 720, height: h + 24 });
await p.screenshot({ path: "docs/atrium-v2/collection-icon-options.png" });
await b.close();
console.log("done");
