# Atrium v2 — iteration on Direction 2

> Base: [Atrium (#104)](../atrium/IMPLEMENTATION.md). This branch keeps Atrium's
> whitespace-and-hairline gallery feel and applies the round of feedback below.
> The original four preview builds are untouched (this is a separate branch/PR).

## What changed

**Layout & type**
- Typography a notch smaller — list **card titles 15.5 → 14px**, reading title 26 → 23px.
- **Thumbnails 75%** of previous size (64 → 48px) — more air per row.
- **Dividers ~25% more visible** between collection items.

**Palette (adopted from Carrel, retuned)**
- **Warm paper background** `#ece5d6` (Carrel's), warm surfaces.
- **No orange/bronze on the light UI**: the chrome accent (buttons, play-rings,
  active tab, FAB, seek fill) is now **graphite** `#262219` — i.e. *the avatar's
  background colour*, per the request.
- **Amber is reserved** for exactly two places: the **reading highlight** and the
  **avatar's complement** (graphite avatar + amber initial). So the warm "lamp"
  only appears the moment you're being read to.
  > Judgment call: I read "use the avatar's background colour as the highlight" as
  > *the UI accent* and kept amber for the reading highlight itself. One-line flip
  > if you meant the reading highlight should go graphite too.

**Reading highlight**
- **Underline removed** — it's now just the amber wash (no bottom rule).

**Names**
- Nav: **Collection · Inbox · Archive · Settings**.
- Item types in the collection: **Articles** and **Passages** ("Passage" replaces
  "Piece").

**Player**
- **Seek bar adopted from Carrel** (waveform of bars), with the **gap between bars
  doubled** and the **bars 25% shorter** (≈18 → 13px tall).
- **Shown only inside a passage** (the reading screen) — it no longer persists on
  the Collection, so it can't sit on top of the "new passage" button.
- **Sits low** on the passage screen now (there's no bottom nav there to clear).
- **Uniform padding on all four sides**; the play button, seek bar and timecodes
  now share one left/right inset.

**Passage top bar**
- Kept the **opacity-gradient** top bar; **removed the divider** (the two together
  read as a hard line over the scrolling text). The gradient now fades to nothing
  exactly where the divider used to sit.

## Screens

![Collection](../shots/atrium-v2/01-library.png)
![Reading — idle](../shots/atrium-v2/07-reading.png)
![Reading — playing, amber highlight (no underline)](../shots/atrium-v2/08-reading-playing.png)
![Highlight over a blockquote](../shots/atrium-v2/09-reading-highlight-quote.png)
![Waveform player + paused](../shots/atrium-v2/10-reading-paused.png)
![Refine streaming](../shots/atrium-v2/12-refine-streaming.png)
![Settings](../shots/atrium-v2/15-settings.png)
![Inbox (shared, 30-day TTL)](../shots/atrium-v2/17-shared.png)
