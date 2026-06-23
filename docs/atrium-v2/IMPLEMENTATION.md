# Atrium — Implementation report

> **Companion documents:** [← Discovery (why the app exists)](./DISCOVERY.md) ·
> [Visual identity — "The Light Well" →](../identity/README.md)
>
> Read the discovery report first for *why the app exists* and the calls we
> locked. This report covers *what shipped* — the **Atrium** design that is the
> production UI today — and how each choice plays out screen by screen.
>
> The screenshots below are captured from the **landed app running off `main`**
> (real Supabase / Vertex / Gemini backend), at the **344 px Fold‑closed cover
> screen** — Atrium's primary form factor.

---

## The idea in one line

**Atrium** is a quiet, warm reading room that can **read your saved text aloud** —
and light up each sentence as it speaks. The seriousness comes from **restraint
and air** rather than ornament: hairline rules instead of boxes, *one* bronze
accent used only where something is live or actionable, and a confident
sans/serif contrast. Saved things live in a **Collection**; a web link is an
**Article**, a piece of text you save is a **Passage**.

It began as one of four exploratory "brand worlds" (see the discovery report);
Atrium — the *modern‑gallery* interpretation of the warm‑serious‑study brief —
is the one that shipped, then was refined into the real product (`globals.css`
design system + `atrium-icons`, wired to the live backend with green CI). The
matching brand mark — the **"Light Well"** logo, PWA shell, favicon and social
card — shipped alongside it; see the [visual‑identity report](../identity/README.md).

## The design system, and why each choice

| Lever | Choice | Why |
|---|---|---|
| **Interface / heading type** | **Inter** | A precise neutral grotesque — the voice of a wall label and a museum sign. It carries the wordmark, the section title, the type‑tags, the nav, the buttons. Tight and modern. |
| **Reading type** | **Source Serif 4** | The *reading body* (passage prose, blockquotes) is set in a warm, readable serif. The sans‑chrome / serif‑reading split is Atrium's signature: the gallery label is sans, the long‑form text is serif. |
| **Accent** | **Bronze** `#a75e0c` (`--accent`) | The *one* warm earth tone. It appears only where something is **live or actionable** — the play‑triangle, the active tab, the type‑tag, the compose button, links, and the reading highlight. Everything else is neutral, so the accent always means "here." |
| **Ink** | **Graphite** `#262219` (`--ink`) | Near‑black warmed toward brown. Primary text and the round avatar; calm and decisive, never a shouty colour. |
| **Surface** | **Warm paper** `#fdfaf7` (`--paper`) | A warm off‑white "paper", never pure white — easy on the eye for long reading, and the reason the screen feels *lit* rather than clinical. |
| **Rows** | **Borderless**, hairline‑separated | No boxes, no shadows — entries sit in air, divided only by a thin rule (`--rule #c8bda3`). Generous padding. This is the structural heart of the gallery feel. |
| **Corner radius** | **2px** | Near‑square — disciplined, not playful. |
| **Highlight** | A soft **bronze "lamp" wash** `rgba(167,94,12,.2)` (`--lamp`) | The spoken sentence gets one atomic fill — **no underline, no ring** — while its paragraph‑mates dim to 0.5. Legible over any markdown. |

`globals.css` is the single source of truth for these tokens; the brand surfaces
(icon, splash, social card) are rasterised from the *same* values — see the
[identity report](../identity/README.md).

Everything is laid out for the **344 px Fold‑closed screen**: a clean masthead
(**Atrium · {Section}**, with a graphite avatar), an airy single column, and a
locked **bottom tab bar** — **Collection · Inbox · Archive · Settings**. A docked
waveform player appears *only on the reading screen*.

> **A note on vocabulary.** "Article", "Passage", "Collection" and "Inbox" are
> **labels only** — the view layer's words. No tables, routes or types were
> renamed underneath; the old "snippet"/"link"/"shared" model is intact below
> the surface.

---

## The Collection

![Collection](./shots/01-collection.png)

Borderless rows separated by hairlines — Articles and Passages together, told
apart by a bronze letter‑spaced `ARTICLE` / `PASSAGE` tag and their thumbnail (a
favicon for a link, or a quiet white glyph tile — a pilcrow `¶` for a Passage, a
framed square `▢` for an Article — when there's none). The ink **"+"** saves a
link; the bronze **compose** button (the round pencil) writes a Passage.

A crucial, deliberate asymmetry lives here: **only a Passage carries a
play‑triangle** and opens the in‑app reading view. **An Article opens its URL in
the browser** — it gets no play‑ring and no reader, because Atrium reads *your*
text aloud, not the live web. The presence or absence of the play‑triangle is how
the list communicates that rule.

## Actions: share, archive, delete

Actions live in the `⋯` menu. Archive is one optimistic tap; delete is confirmed
(a soft‑delete underneath); share is a sheet with one‑tap recent recipients.

![Card menu](./shots/02-card-menu.png)
![Share sheet](./shots/03-share-sheet.png)
![Share sent](./shots/04-share-sent.png)
![Delete confirm](./shots/05-delete-confirm.png)

A share is a **one‑time copy** sent to an email. If the recipient has no account
yet it's **queued** and claimed on their next sign‑in — *"Queued for … — they'll
get it the first time they sign in"* — and it simply **waits**; there is no expiry
to spell out. (An earlier exploration toyed with a 30‑day lifetime; the shipped
product carries none.)

## The reading room

Inter title over a Source Serif body — the gallery's defining contrast. A **bronze
"Listen"** is the hero; **"Refine"** is a quiet ghost button. Edit / share /
archive / delete sit as small icon buttons below.

![Reading view](./shots/06-reading.png)

When you've listened before, the primary button reads **"Continue"** (resuming
the last sentence you heard) and a small restart control appears beside it to
start from the top — the resume point is remembered per passage. A fresh,
never‑played passage simply shows **"Listen."**

### Highlight + follow‑scroll over real markdown

As audio plays, the spoken sentence gets the **bronze lamp wash** while its
neighbours in the same paragraph **dim**, and the view eases to keep it in frame.
It stays legible over a bronze‑ruled blockquote, a list, a hyperlink and a code
block:

![Playing](./shots/07-reading-playing.png)
![Highlight over a blockquote / list](./shots/08-reading-highlight-quote.png)
![Highlight over a link](./shots/09-reading-highlight-link.png)

The **docked waveform player** sits flush at the bottom of the reading screen — a
round bronze play/pause, the passage title with a paragraph counter (`1/8`), a
"reading aloud" status line, and a tick‑bar seeker. Tapping any sentence seeks
there; the highlight and the player stay in lock‑step. (The spoken sentence is
*estimated* from per‑paragraph playback time — the TTS engine returns no word
timestamps — so play / pause / seek all behave against the real audio clock.)

![Paused](./shots/10-reading-paused.png)

### Refine

Refine is **inline, streaming, and reversible**, and it **respects the source**:
it tidies pasted text for the ear — repairing broken paste artifacts, summarising
code blocks — but it never *rewrites* your words, and a one‑tap Revert is always
there.

![Refine panel](./shots/11-refine-panel.png)
![Refine working](./shots/12-refine-streaming.png)

## Editing, Settings, Archive, Inbox

The editor splits **Markdown** / **Preview**. Settings is now a **primary tab** —
a data‑driven Profile + Notifications page (the Notifications toggle requests the
OS prompt only on Save). Archive holds soft‑deleted and archived items, restoring
them to the **top** of the Collection. The **Inbox** (received shares) uses
**inline** controls — accept (`+`, "to collection") or dismiss (`✕`) — rather
than the old swipe gesture.

![Edit — Markdown](./shots/13-edit-write.png)
![Edit — Preview](./shots/14-edit-preview.png)
![Settings](./shots/15-settings.png)
![Archive](./shots/16-archive.png)
![Inbox](./shots/17-inbox.png)

## Sign‑in

![Login](./shots/18-login.png)

One calm screen: the **"Light Well"** mark over the **Atrium** wordmark, the line
**"A quiet place to read — and be read to,"** and *Continue with Google*. The
sign‑in screen and the in‑app masthead now speak with **one name** — the earlier
mid‑rename (an "Atrium" masthead over a "READER" sign‑in) was resolved when the
brand identity shipped. See the [visual‑identity report](../identity/README.md).

---

## What's real

Unlike the original exploration — which ran on a faithful *mock* backend so we
could move fast on feel — **this is the shipped product**. The captures above are
the live app: real Supabase storage, real Vertex/Gemini TTS and Refine,
optimistic mutations, the gapless background‑audio engine, and the full
test/CI suite green. Atrium is now just *the UI* — `globals.css`, the
`atrium-icons` set, the Inter/Source‑Serif pairing, and the "Light Well"
identity — sitting on the real logic.
