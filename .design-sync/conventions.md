# Atrium · Reader design system

Atrium is a **warm-paper, graphite-ink, single-bronze-accent** reading app system: lots of
air, hairline rules, near-square (2px) corners, restrained colour. The shipped surface is a
**CSS design system** (design tokens + semantic classes in `styles.css`) plus a React **icon
set** (`window.Atrium.*`). There are no other React components — build layouts with plain
elements carrying the semantic classes below, not utility classes.

## Setup — no provider, just load the stylesheet

There is no React provider or theme wrapper. The entire look comes from `styles.css` (it
`@import`s the tokens, the two fonts, and `_ds_bundle.css`). Load it once at the app root and
everything inherits warm paper + graphite ink. Icons are presentational SVGs that need no
context.

## Styling idiom — CSS variables + semantic classes

Style THROUGH the tokens and classes; never hardcode hex or invent class names.

**Tokens** (`var(--*)`): colour — `--paper` (page bg), `--surface`, `--surface-2`, `--ink`
(text), `--ink-soft`, `--muted`, `--accent` (the one bronze), `--accent-soft`, `--danger`,
`--rule` / `--rule-soft` (dividers), `--lamp` (translucent accent wash / TTS highlight).
Depth — `--shadow-sm`, `--shadow-md`, `--shadow-lift`. Shape — `--radius` (2px).
Type — `--font-display` (Inter, UI + headings), `--font-body` (Source Serif 4, reading).

**Class families** (all in `styles.css`):
- Buttons: `.btn` + `.btn-brass` (bronze primary), `.btn-ghost`, `.btn-danger`, `.btn-block`,
  `.btn-lg`; `.icon-btn` for an icon-only control; `.fab` for the floating action button.
- Cards / lists: `.card` with `.card-title`, `.card-body`, `.card-meta`, `.card-actions`;
  `.list`; `.thumb` / `.thumb-glyph`; `.type-tag` (the small "Article"/"Passage" label).
- Chrome / nav: `.masthead` (`.masthead-brand`, `.masthead-section`, `.wordmark`); bottom
  `.tabbar` of `.tab`.
- Overlays: `.dialog`, `.sheet` (`.sheet-title`, `.sheet-grip`), `.menu`, `.scrim`.
- Reading / player: `.prose` (article body, serif), `.read-title`, `.read-actions`, `.refine`;
  the docked `.mini` player (`.mini-row`, `.mini-title`, `.mini-btn`) and `.scrub`
  (`.scrub-fill`, `.scrub-knob`, `.scrub-marker`).
- Forms / settings: `.field`, `.label`, `.toggle`, `.setting-card`, `.setting-row`,
  `.status-pill`.
- Type / state: `.display` (large display heading), `.skeleton` + `.shimmer` (loading).

## Icons (`window.Atrium.*`)

27 line/fill glyphs on a 24×24 grid: `Play Pause Prev Next Dots Bookmark Inbox Sliders Back
Share ArchiveDown Trash Sparkle Restore Download Plus Check X Pencil Clock Copy Cut Paste Undo
Redo ToTop ToBottom`. Each takes a single `className` prop; **size via a width/height class and
colour via `currentColor`** (the glyph inherits its parent's text colour). Default intrinsic
size is 20px; set a class to resize.

## Where the truth lives

Read `styles.css` (and its `@import`ed `_ds_bundle.css`) for the full rule set before styling,
and the per-icon docs under `components/icons/`.

## Idiomatic snippet

```jsx
// A bronze primary action with an icon — Atrium classes + tokens, library glyph.
<button className="btn btn-brass">
  <Atrium.Play className="ic" />  {/* .ic { width:18px; height:18px } — inherits currentColor */}
  Listen
</button>

// A card row
<article className="card">
  <h3 className="card-title">On Reading</h3>
  <p className="card-body">A warm-paper passage, set in Source Serif 4.</p>
  <span className="type-tag">Passage</span>
</article>
```
