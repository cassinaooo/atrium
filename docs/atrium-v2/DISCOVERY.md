# Discovery — the reading room we built

> **Companion documents:** [Atrium — Implementation report →](./IMPLEMENTATION.md) ·
> [Visual identity →](../identity/README.md)
>
> This file is the *why* behind the design that shipped. It traces the thinking
> that led to **Atrium** — the production UI today — and how it feels in use.
> The implementation report covers the *how*, screen by screen.

---

This is written for a non‑designer. Where a design term shows up, it's explained
in plain language the first time. The point of this phase wasn't to pick fonts —
it was to agree on **what the app is for**, so the visual choices had something
to be *right about*.

## 1. Why this app exists

Stripped to one sentence: **it's a private reading room that can read to you.**

You capture two kinds of things — **Articles** (web links to get to later) and
**Passages** (text you paste or write). The app's signature, the thing nothing
else in your day does, is turning a Passage into **spoken audio with the words
lit up as they're read** — so you can listen on a commute and still *follow*,
rather than just half‑hear.

Four values sit underneath the features, in priority order:

1. **The reading‑while‑listening experience.** The soul, and the hardest thing
   to get right (the lit sentence, the follow‑scroll, gapless background audio).
   It's also the differentiator. Everything else serves it.
2. **Effortless capture.** Paste a URL, it's saved. No forms, no friction.
3. **Trustworthy, reversible curation.** Archive, restore‑to‑top, soft‑delete,
   confirm before anything permanent. The app never loses your stuff.
4. **Human‑scale sharing.** Send one piece to one person by email; it waits for
   them. Quiet, not a social network.

A telling detail: **Refine** — the "tidy this for listening" feature — is
explicitly forbidden from *rewriting* your text. It only repairs broken paste
artifacts and narrates code. **The app respects the source.** That restraint is
part of the personality, not a missing feature.

## 2. The journey, as it shipped

```
Sign in (Google)
   ↓
Collection  ──  Inbox  ──  Archive  ──  Settings      (bottom tabs)
   │
 paste a URL  → Article (opens in the browser)
 write/paste  → Passage → reading view
                   ▶ Listen / Continue   (paragraph‑by‑paragraph TTS, sentence highlight, follow‑scroll)
                   ✦ Refine              (streaming, reversible, never rewrites)
                   ⋯ Share / Archive / Delete / Edit
```

Three things we changed up front, and kept:

- **One merged library.** The old "Links" and "Snippets" tabs became a single
  **Collection** — one shelf of saved things. Simpler model, and it fits a
  listening‑first product: everything is just *something to be read to you*.
- **Renamed the jargon.** "Snippets" is an engineering word; in the UI a saved
  text is a **Passage**, a link is an **Article**. (Labels only — nothing was
  renamed in the database.)
- **Navigation at the bottom.** A four‑tab bar within thumb reach — see the
  form‑factor note below. Settings became a primary tab, not a buried menu.

## 3. The form factor changed — and it mattered

The primary device is the **Galaxy Z Fold 6 *closed* (cover) screen**: about
**344 CSS pixels wide** and very tall (~22:9). That's *narrower* than an iPhone
(~390 px) and far narrower than the old target (the unfolded 884 px inner
screen).

Consequences the whole design obeys:

- **Single column, always.** No room for side‑by‑side anything.
- **Thumb reach rules.** The most‑used controls live at the **bottom**: the tab
  bar, with the audio player docked just above it on the reading screen. The top
  of a 22:9 screen is unreachable one‑handed.
- **Tuned for a skinny column** — generous line height, ~44 px tap targets,
  titles that wrap gracefully at two lines.

Designed at **344 px first**, sanity‑checked at iPhone width and the unfolded
884 px (a comfortable secondary).

## 4. A two‑minute design primer

So the rest makes sense, here are the levers:

- **Typography** — the typefaces and how text is sized/spaced. A *serif* (little
  feet on the letters) feels literary and calm; a *sans‑serif* feels modern and
  neutral. Atrium pairs the two on purpose (see §6).
- **Colour** — usually one **accent** (the "brand" colour, used for actions) plus
  **neutrals** (backgrounds, text, rules). A *warm* neutral leans cream/brown.
- **Spacing** — whitespace isn't empty, it's structure. More space reads calmer
  and more premium.
- **Corner radius** — how rounded boxes are. Sharp corners read serious/precise.
  (You asked for **minimal radius**.)
- **Motion** — restrained motion feels serious; it should *explain* (where did
  this come from?) more than decorate.

## 5. The calls we locked — and what they became

| The decision | What it became in Atrium |
|---|---|
| **Feel:** a warm, serious *reading study* — leather, wood, lamplight; clean and disciplined, *not* cosy‑cottage. Warmth from material & light, not roundness → minimal radius. | Warm **paper** `#fdfaf7`, **graphite** ink `#262219`, one **bronze** accent `#a75e0c`, 2px corners. A room that feels *lit*, not clinical. |
| **Listening‑first.** Being read to is the hero. | The reading view's hero is **Listen / Continue**; the lit sentence + follow‑scroll is the centrepiece; a docked waveform player. |
| **One polished theme.** Warm light — not pure white. No dark/sepia toggle. | A single warm‑paper theme everywhere. |
| **Merge** Links + Snippets into one library. | The **Collection** — Articles and Passages in one hairline‑separated list. |
| **Minimal, disciplined chrome.** | Borderless rows, hairline rules, the single accent that *always* means "here." |

## 6. How we got here, and how it feels

We explored **four "brand worlds"** against the same brief — three serious rooms
(a classic library, a modern gallery, a study desk) and one deliberate brutalist
*opposite* — then chose the **modern gallery**: **Atrium**. The gallery reading
is the one that delivered the brief's "warm but disciplined" without tipping into
either cold minimalism or cosy clutter.

What the interface *communicates*, grounded in the shipped screens:

- **Warm paper + graphite + one bronze accent** says *calm, premium, trustworthy*
  — a place for things worth your full attention. Because nothing else is
  coloured, every bronze mark (a play‑triangle, the active tab, a link, the
  reading highlight) reads instantly as "live."
- **Sans chrome over a serif reading body** is the signature contrast: the
  interface speaks in a precise modern voice (a wall label), the *text you read*
  speaks in a literary one (a well‑set book). It tells you the content is the
  point.
- **The lit sentence with its neighbours dimmed** is the emotional core. It feels
  like a gentle spotlight doing the work of holding your place — *focused
  serenity, effortlessly guided*. It's the single screen that sells the whole
  product.

The same idea carried into the **brand mark** that later shipped: a squared letter
"A" in graphite, crossed by a bronze crossbar bent like an open book — the accent
bronze of the lit sentence, abstracted into the letterform. (See the
[visual‑identity report](../identity/README.md).)

Who it's for: a reader who values attention — the commuter, the
student, the knowledge‑worker who *means* to read the long thing and wants to be
read to while they do. To them the restraint reads as quality and focus.

## 7. The honest trade‑offs

A disciplined design earns its calm by *leaving things out*. Some of those are
clearly the point; some have a real cost worth naming.

- **Articles vs Passages is a learned model.** Only Passages get a play‑triangle
  and a reader; Articles open in the browser, by design — Atrium reads *your*
  text, not the live web. The list communicates this only through the presence of
  the play‑triangle. It's coherent, but not self‑evident on first run.
- **Icon‑only affordances trade discoverability for quiet.** The compose pencil
  and the avatar are unlabeled. That keeps the masthead serene; it also asks a
  new user to learn what they do. We accept the trade in the name of calm — and
  flag it as the place restraint comes closest to obscurity.
- **One warm theme, no toggles.** A single polished theme keeps the product
  coherent and was an explicit call — at the cost of the font‑size / dark‑mode
  knobs some readers expect. (Adding those wouldn't violate "respect the source";
  it's a deliberate scoping, not an oversight.)
- **A mainstream, feed‑era user may find it austere.** No vibrant visuals, no
  discovery feed, no dopamine. That's intentional — it's a *study*, not a
  scroll — but it means the product chooses depth over reach.

## 8. What's real now

This is no longer a prototype. The original four explorations ran on a faithful
*mock* backend so we could move fast on feel; **Atrium shipped for real** — wired
to Supabase, Vertex/Gemini TTS and Refine, the gapless background‑audio engine,
and a green test/CI suite. The look settled, and so did the **name**: the
**Atrium** brand identity (logo, PWA shell, favicon, social card) shipped on top,
retiring the old blue "Reader" placeholder so the sign‑in screen and the in‑app
masthead finally speak with one voice. Everything in the implementation report is
captured from the live app. The "feel" decisions held; the room is built.
