# Atrium — Implementation report

> **Companion document:** [← Discovery (shared rationale)](../DISCOVERY.md)
>
> Read the discovery report first for *why the app exists* and the decisions we
> locked. This report covers *how Direction 2 — Atrium — interprets them*.

---

## The idea in one line

**Atrium** is the *modern gallery* interpretation of the warm-serious-study brief:
a quiet contemporary space lit from above, where each saved piece hangs like an
exhibit. The seriousness comes from **restraint and air** rather than ornament —
hairline rules instead of boxes, one clay accent used sparingly, and confident
typographic contrast. Saved things live in a **Collection**; pasted text is a
**Piece**; settings are your **Account**.

It shares Lectern's *bones* (the patterns you locked — bottom nav, per-card
play-ring, player-cued-on-open, merged library, links-open-in-reader) but is a
deliberately different *room*.

## The design system, and why each choice

| Lever | Choice | Why |
|---|---|---|
| **Display / UI type** | **Inter** | A precise neutral grotesque — the voice of a wall label and a museum sign. Tight tracking at large sizes reads modern and confident. |
| **Reading type** | **Source Serif 4** | Pairs a warm, readable serif *body* against the sans headings — the gallery's signature sans/serif contrast, and easier on the eyes for long reading than an all-sans page. |
| **Accent** | **Clay** `#b5563a` | One warm earth tone, used *sparingly* — play-rings, the active tab, links, and the reading highlight. Everything else is neutral, so the accent always means "here." |
| **Primary button** | **Ink** (near-black) | A gallery "black button" — calm, decisive, never shouty. The accent is reserved for state, not chrome. |
| **Surface** | Limestone `#ece8e1`, lit from above | A warm bone neutral (never white), with a faint top-down light gradient so the screen feels *lit*, like a gallery skylight. |
| **Cards** | **Borderless**, hairline-separated rows | No boxes, no shadows — pieces sit in air, divided only by thin rules. Generous padding. This is the biggest structural difference from Lectern's bordered cards. |
| **Corner radius** | **2px** | Near-square, per the brief. |
| **Highlight** | A quiet **clay wash + underline** | Restrained enough for a gallery, legible over any markdown. |

Laid out for the **344px Fold-closed screen**: a clean masthead (Inter wordmark +
ink avatar, hairline underline), an airy single column, and the locked **bottom
tab bar** (Collection / Shared / Archive / Account) with a **slim plinth player**
docked above it.

---

## The Collection

![Library](../shots/atrium/01-library.png)

Borderless rows separated by hairlines — links and Pieces together, told apart by
a clay `ARTICLE` / `PIECE` label and their thumbnail (or a quiet minimal glyph
when there's none). Each row carries a **clay outline play-ring** to start
listening from the list. The ink "+" saves a link; the clay compose button writes
a Piece. Loading is a matching airy shimmer:

![Loading](../shots/atrium/02-library-loading.png)

## Actions: share, archive, delete

Actions live in the `⋯` menu. Archive is one optimistic tap; delete is confirmed;
share is a sheet with one-tap recipients and the **30-day lifetime** spelled out:

![Card menu](../shots/atrium/03-card-menu.png)
![Share sheet](../shots/atrium/04-share-sheet.png)
![Share sent](../shots/atrium/05-share-sent.png)
![Delete confirm](../shots/atrium/06-delete-confirm.png)

## The reading room

Inter title over a Source Serif body — the gallery's defining contrast. An **ink
"Listen"** is the hero; "Refine" is a quiet ghost button.

![Reading view](../shots/atrium/07-reading.png)

### Highlight + follow-scroll over real markdown

The spoken sentence gets a **quiet clay wash with a clay underline**, neighbours
dimmed, the view easing to follow. It stays legible over a blockquote, a list, a
hyperlink and the dark code block:

![Playing](../shots/atrium/08-reading-playing.png)
![Highlight over blockquote/list](../shots/atrium/09-reading-highlight-quote.png)
![Highlight over a link](../shots/atrium/09b-reading-highlight-link.png)

The **slim plinth player** docks above the tab bar — a thin clay progress line,
minimal controls, precise type. Seek / pause / resume behave against the simulated
audio clock:

![Paused](../shots/atrium/10-reading-paused.png)

### Refine

Inline, streaming, reversible — same faithful contract, gallery-quiet styling:

![Refine panel](../shots/atrium/11-refine-panel.png)
![Refine streaming](../shots/atrium/12-refine-streaming.png)

## Editing, Account, Archive, Shared

![Edit — write](../shots/atrium/13-edit-write.png)
![Edit — preview](../shots/atrium/14-edit-preview.png)
![Account / settings](../shots/atrium/15-settings.png)
![Archive](../shots/atrium/16-archive.png)
![Shared with me](../shots/atrium/17-shared.png)

## Landing & login

![Landing](../shots/atrium/18-landing.png)
![Login](../shots/atrium/19-login.png)
![Link reading view](../shots/atrium/20-reading-link.png)

---

## Mock vs real, and how it relates to the other directions

Identical to the shared harness described in the [discovery report](../DISCOVERY.md):
optimistic mutations + simulated latency, a simulated audio clock driving the
highlight, streaming refine, the 30-day TTL surfaced in the share UI. Atrium reuses
the exact same `src/proto/mock/*` behavior layer as Lectern — only the **design
system** (`globals.css`), the **fonts** (`layout.tsx`), and the **brand strings**
(`_components/brand.ts`) differ. That's the deliberate proof that the locked
patterns hold while the *room* changes completely.
