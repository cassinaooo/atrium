# Default thumbnail glyph options

When a row has no real thumbnail (every Passage, and Articles whose favicon is
missing) we show a glyph tile instead: a **white** square (subtle drop shadow),
with the glyph in the **accent** colour (`--accent`), Inter, ~19px.

Two glyphs are needed — one for **Article** (a saved link / web page) and one for
**Passage** (a text clipping). Pick one from each list (or suggest your own) and
I'll wire them into `CollectionRow` + `SharedCard`.

> They're single Unicode characters rendered in Inter, so they stay crisp at any
> DPR and recolour for free. (Avoid emoji — those force their own colour.)

## Article — options

| # | Glyph | Name | Why it fits |
|---|:---:|---|---|
| A | `▢` | Rounded square (current) | A neutral "framed page". Quiet, geometric, matches the 2px-corner language. |
| B | `▤` | Lined square | Reads as a page of text / an article. A touch more literal than the plain frame. |
| C | `↗` | Up-right arrow | "Opens out" — an external link (Articles open in a new tab). Most action-forward. |
| D | `◫` | Square, vertical rule | Page-with-margin feel; distinct from the Passage marks without being busy. |
| E | `§` | Section sign | "A document / section." Typographic rather than geometric — pairs well with a serif. |

## Passage — options

| # | Glyph | Name | Why it fits |
|---|:---:|---|---|
| A | `¶` | Pilcrow (current) | The paragraph mark — unambiguously "text". Classic, typographic. |
| B | `❝` | Quote (heavy) | "A passage / quotation." Strong, recognisable as saved words. |
| C | `“` | Curly open-quote | Lighter, more refined version of B — sits nicely in the serif world. |
| D | `☰` | Three lines | Lines of text. Geometric, pairs cleanly with Article option B/D. |
| E | `✎` | Pencil | "Something you wrote/clipped." More human, slightly less abstract. |

## Suggested pairings

- **Geometric:** Article `▢` + Passage `☰` (both shape-based, calm).
- **Typographic:** Article `§` + Passage `¶` (both type marks, serif-friendly).
- **Literal:** Article `↗` (opens out) + Passage `❝` (saved words) — clearest at a glance.

Tell me the two you want (e.g. "Article C, Passage B") and I'll apply them.
