# Carrel — Implementation report

> **Companion document:** [← Discovery (shared rationale)](../DISCOVERY.md)
>
> Read the discovery report first for *why the app exists* and the locked
> decisions. This report covers *how Direction 3 — Carrel — interprets them*.

---

## The idea in one line

A **carrel** is the private partitioned reading desk in a library — the "sharp
small side table by the chair" from your brief. **Carrel** is the *focused
instrument* interpretation: warm paper and graphite, with a single **amber
desk-lamp** accent that literally **glows** on whatever is active or playing. It's
the most listening-*forward* of the four — a transport for being read to. Saved
things sit **On the desk**; pasted text is a **Clipping**; the home tab is your
**Desk**.

## The design system, and why each choice

| Lever | Choice | Why |
|---|---|---|
| **Reading type** | **IBM Plex Serif** | A sturdy, slightly mechanical text serif — bookish but built, like a well-made tool. |
| **Label type** | **IBM Plex Mono** | Every label, count, tag and timecode is monospace. Mono reads as *instrumentation* — it's the typeface of a control surface, and it makes numbers line up. This is the choice that most separates Carrel from the other rooms. |
| **Accent** | **Amber** `#c0892a`, with a **glow** | The colour and behaviour of a desk lamp. It doesn't just tint the active element — it casts a soft halo (`box-shadow`) on the play button, the active tab, and the spoken line. "The lamp falls on what you're reading." |
| **Surface** | Warm paper `#ece5d6` + graphite ink | Warm and serious, but cooler and more utilitarian than Lectern's cream. |
| **Cards** | **Panels with an amber left spine** | Each item is a small instrument panel — bordered, denser, with a 2px amber edge like a labelled rack unit. |
| **Player** | A **waveform transport** | The signature: the scrubber is a waveform of amber bars with a hard playhead, mono timecodes, and "CLIPPING 7 OF 13 · READING ALOUD". It reads as a deck for listening, not an afterthought bar. |
| **Corner radius** | **2px** | Near-square, per the brief. |

---

## On the desk (the library)

![Library](../shots/carrel/01-library.png)

Dense instrument panels, each with an amber spine, a mono `ARTICLE` / `CLIPPING`
tag and mono listen time, and an **amber play button that glows**. Glyph fallbacks
use editorial marks (§ for an article, ¶ for a clipping). The mono "ON THE DESK"
rule labels the surface. Loading mirrors the panels:

![Loading](../shots/carrel/02-library-loading.png)

## Actions: share, archive, delete

`⋯` menu with mono items; archive is one optimistic tap, delete is confirmed (the
dialog gets a red top-edge), share is a sheet with one-tap recipients and the
**30-day lifetime** stated:

![Card menu](../shots/carrel/03-card-menu.png)
![Share sheet](../shots/carrel/04-share-sheet.png)
![Share sent](../shots/carrel/05-share-sent.png)
![Delete confirm](../shots/carrel/06-delete-confirm.png)

## The reading room

Plex Serif body under a mono header. The hero **LISTEN** button glows amber.

![Reading view](../shots/carrel/07-reading.png)

### The desk lamp on the line

The spoken sentence is lit with a **warm amber glow** (a soft halo, not just a
fill), neighbours dimmed, the view easing to follow. It stays legible over the
blockquote (amber spine), the list, a hyperlink, and the amber-edged dark code
block:

![Playing](../shots/carrel/08-reading-playing.png)
![Highlight over blockquote/list](../shots/carrel/09-reading-highlight-quote.png)
![Highlight over a link](../shots/carrel/09b-reading-highlight-link.png)

The **waveform transport** docks above the tab bar — amber bars, a hard playhead,
mono timecodes. Seek / pause / resume run against the simulated audio clock:

![Paused](../shots/carrel/10-reading-paused.png)

### Refine

Inline, streaming in mono (it reads like a console transcript while it works),
auto-applied and reversible:

![Refine panel](../shots/carrel/11-refine-panel.png)
![Refine streaming](../shots/carrel/12-refine-streaming.png)

## Editing, Settings, Archive, Shared

![Edit — write](../shots/carrel/13-edit-write.png)
![Edit — preview](../shots/carrel/14-edit-preview.png)
![Settings](../shots/carrel/15-settings.png)
![Archive](../shots/carrel/16-archive.png)
![Shared with me](../shots/carrel/17-shared.png)

## Landing & login

![Landing](../shots/carrel/18-landing.png)
![Login](../shots/carrel/19-login.png)
![Link reading view](../shots/carrel/20-reading-link.png)

---

## Mock vs real

Identical shared harness (`src/proto/mock/*`) to the other directions — optimistic
mutations + simulated latency, the simulated audio clock driving the highlight,
streaming refine, the 30-day TTL in the share UI. Only `globals.css`, the fonts in
`layout.tsx`, and `_components/brand.ts` differ. The waveform transport is pure CSS
on the shared scrubber markup — no behavioural change, so seek/pause/resume work
exactly as in the other rooms.
