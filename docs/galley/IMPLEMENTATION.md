# Galley — Implementation report (the opposite)

> **Companion document:** [← Discovery (shared rationale)](../DISCOVERY.md)
>
> Read the discovery report first. This report covers *how Direction 4 — Galley —
> deliberately inverts the brief* while holding the same quality bar.

---

## The idea in one line

Every other direction is a warm, hushed room. **Galley** is the **opposite**: a
raw galley proof — stark high-contrast **black on white**, **monospace**, hard 2px
borders, **zero corner radius, no shadows**, an **exposed grid**, and exactly one
signal colour (**red**) plus a single **yellow highlighter** for the spoken line.
No warmth, by design. The discipline shows up as *severity* instead of softness.

This is the control case: same product, same locked patterns, same faithful
behaviour — proving the architecture holds even when the aesthetic is pushed as
far from the study as a high-quality design can go. Saved things are the
**Index**; pasted text is a **Text**; incoming shares are the **Inbox**.

## The design system, and why each choice

| Lever | Choice | Why it's the opposite |
|---|---|---|
| **Type** | **JetBrains Mono** for *everything* chrome + titles; **Space Grotesk** for the reading body | Monospace is the whole signal — it reads as raw, technical, undecorated. The warm directions used characterful serifs; this uses a typewriter. |
| **Palette** | Pure **white / black**, one **signal red** `#ff2d2d`, one **highlighter yellow** `#ffe500` | No warm neutrals at all. Colour is information, not atmosphere. |
| **Borders** | Hard **1.5–2px solid black**, everywhere | The warm rooms separated things with whitespace, hairlines or light. Galley draws every boundary as a hard line — an **exposed grid**. Cards are boxes with internal dividers between thumbnail / body / play / menu. |
| **Radius / shadow** | **0 / none** | Maximally square and flat. Depth is implied by borders, never by blur. |
| **Highlight** | A hard **yellow highlighter swipe** (black outline, `box-decoration-break` so it wraps cleanly) | Instead of a soft lamplight wash, it's a literal marker pen on a proof — black text on yellow, maximally legible over any markdown. |
| **Motion** | **Stepped** (`steps()`) animations | Even the motion is anti-smooth — it snaps, it doesn't glide. |
| **Buttons / active states** | **Inverted** (black fill / white text) | The active tab is a solid black block; the primary button is black. Brutalist clarity. |

The high-quality bar still holds: precise alignment to the grid, deliberate
hierarchy, a generous reading measure and line-height, real tap targets.

---

## Index (the library)

![Library](../shots/galley/01-library.png)

An exposed grid of hard-bordered boxes. Each row is divided into cells —
thumbnail │ title block │ play │ menu — by black rules. `TEXT` / `LINK` are
inverted tag chips; meta is mono ("20 MIN"). Glyph fallbacks are mono marks (↗ for
a link, ¶ for a text). The FAB is the lone red object on the screen. Loading is a
hard striped shimmer:

![Loading](../shots/galley/02-library-loading.png)

## Actions: share, archive, delete

`⋯` menu (uppercase mono; active item inverts to black). Archive is one optimistic
tap; delete is confirmed; share is a hard sheet with the **30-day lifetime**
stated plainly:

![Card menu](../shots/galley/03-card-menu.png)
![Share sheet](../shots/galley/04-share-sheet.png)
![Share sent](../shots/galley/05-share-sent.png)
![Delete confirm](../shots/galley/06-delete-confirm.png)

## The reading room

Uppercase mono header + title; Space Grotesk body for a readable measure. The hero
is a black **LISTEN** button.

![Reading view](../shots/galley/07-reading.png)

### The highlighter

The spoken sentence gets a **hard yellow highlighter box** with a black outline —
raw and unmistakable, and (because black-on-yellow is the most legible pairing
there is) it reads cleanly over the blockquote, the list, a hyperlink, and the
solid-black code block:

![Playing](../shots/galley/08-reading-playing.png)
![Highlight over blockquote/list](../shots/galley/09-reading-highlight-quote.png)
![Highlight over a link](../shots/galley/09b-reading-highlight-link.png)

The transport is a hard-bordered bar: square black play button, a black progress
fill with a **red playhead**, mono timecodes, "TEXT 7 OF 13 · READING ALOUD".
Seek / pause / resume run on the same simulated audio clock as every other room:

![Paused](../shots/galley/10-reading-paused.png)

### Refine

Inline, streaming in mono (it literally looks like a console transcript while it
runs), auto-applied, reversible:

![Refine panel](../shots/galley/11-refine-panel.png)
![Refine streaming](../shots/galley/12-refine-streaming.png)

## Editing, Config, Archive, Inbox

![Edit — write](../shots/galley/13-edit-write.png)
![Edit — preview](../shots/galley/14-edit-preview.png)
![Config / settings](../shots/galley/15-settings.png)
![Archive](../shots/galley/16-archive.png)
![Inbox / shared](../shots/galley/17-shared.png)

## Landing & login

![Landing](../shots/galley/18-landing.png)
![Login](../shots/galley/19-login.png)
![Link reading view](../shots/galley/20-reading-link.png)

---

## Why this matters as the fourth option

Galley is the stress test. It uses the **identical** `src/proto/mock/*` behavior
layer, the identical components, and the locked shared patterns — only
`globals.css`, the fonts, and `_components/brand.ts` change. If the product holds
up *here* — at the furthest possible remove from the warm study — then the
architecture is sound, and the warm directions are a *choice* rather than a
constraint. It's also a genuine, shippable aesthetic in its own right for anyone
who wants the antithesis of cosy.
