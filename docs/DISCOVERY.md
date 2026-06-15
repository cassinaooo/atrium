# Discovery — UI redesign exploration

> **Companion document:** [Lectern — Implementation report →](./lectern/IMPLEMENTATION.md)
>
> This file is the shared *why* behind all four exploration directions. Each
> direction's PR carries this same discovery report plus its own implementation
> report; jump between them with the link above.

---

This is written for a non-designer. Where a design term shows up, it's explained
in plain language the first time. The goal of this phase wasn't to pick fonts —
it was to agree on **what the app is for** so the visual choices have something
to be *right about*.

## 1. Why this app exists

Stripped to one sentence: **it's a private reading room that can read to you.**

You capture two kinds of things — **links** (articles to get to later) and
**text you paste in** (today called "snippets"). The app's signature, the thing
nothing else in your life does, is turning any of it into **spoken audio with the
words lit up as they're read**, so you can listen on a commute and still *follow*
rather than just half-hear.

Reading the codebase and the journey, four values sit underneath the features —
in priority order:

1. **The reading-while-listening experience.** This is the soul and the hardest
   thing to get right (highlight, follow-scroll, gapless background audio). It's
   also the differentiator. Everything else is in service of it.
2. **Effortless capture.** Paste a URL, it's saved. No friction, no forms.
3. **Trustworthy, reversible curation.** Archive, restore, soft-delete, confirm
   before anything permanent. The app never loses your stuff.
4. **Human-scale sharing.** Send one piece to one friend by email; it waits for
   them. Quiet, not a social network.

A telling detail: the "Refine with LLM" feature is explicitly forbidden from
*rewriting* your text — it only repairs broken paste artifacts and narrates code.
**The app respects the source.** That restraint is part of the personality.

## 2. The user journey (today)

```
Login (Google)
   ↓
Home: Links  ──tab──  Snippets  ──tab──  Archive  ──tab──  Shared with me
   │                    │
 paste URL          create/paste text
 → card             → reading view
   │                    │
   └──────── reading view ───────┐
                 ▶ Listen (paragraph-by-paragraph TTS, sentence highlight, follow-scroll)
                 ✦ Refine (streaming LLM cleanup, inline)
                 ⋯ Share / Archive / Delete / Edit
```

**What we changed in the exploration** (agreed up front):

- **Merged the two tabs into one library.** "Links" and "Snippets" became a
  single *shelf* of saved things, filterable by type. Simpler mental model, and
  it fits a listening-first product: everything is just *something to be read to
  you*. (See §5.)
- **Renamed "snippets."** The word is engineering jargon. Each direction proposes
  its own term (Passages, Pieces, Clippings, Texts).
- **Moved navigation to the bottom.** See the form-factor note below.

## 3. The form factor changed — and it matters a lot

The primary device is now the **Galaxy Z Fold 6 *closed* (cover) screen**: about
**344 CSS pixels wide** and very tall (~22:9). That's *narrower* than an iPhone
(~390px) and far narrower than the old target (the unfolded 884px inner screen).

Practical consequences, which every direction obeys:

- **Single column, always.** There's no room for side-by-side anything.
- **Thumb reach rules.** The most-used controls live at the **bottom**: a bottom
  tab bar, with the audio player docked just above it. The top of a 22:9 screen
  is unreachable one-handed.
- **Typography and tap targets are tuned for a skinny column** — generous line
  height, ~44px minimum touch targets, titles that wrap gracefully at 2 lines.

Everything was designed at **344px first**, then sanity-checked at iPhone width
(~390) and the unfolded 884px (a comfortable secondary). Web desktop is
functional but not the priority.

## 4. Design vocabulary (a 2-minute primer)

So the implementation reports make sense, here are the levers a designer pulls:

- **Typography** — the choice of typefaces and how text is sized/spaced. A
  *serif* (letters with little feet, like this document's headings in the
  prototypes) feels literary and calm; a *sans-serif* feels modern and neutral; a
  *monospace* (typewriter-like, every letter same width) feels technical and raw.
  *Type scale* is the set of sizes; *leading* (line-height) is the space between
  lines — generous leading is restful for long reading.
- **Color palette** — usually one **accent** (the "brand" color used for actions)
  plus a range of **neutrals** (backgrounds, text, borders). A *warm* neutral
  leans toward cream/brown; a *cool* one toward grey/blue.
- **Spacing & layout** — whitespace isn't empty, it's structure. More space = calmer
  and more premium; less space = denser and more efficient.
- **Corner radius** — how rounded boxes are. Sharp corners read serious/precise;
  big rounded corners read friendly/playful. (You asked for **minimal radius**.)
- **Elevation** — shadows that imply layers (a menu floating above a card).
- **Iconography** — the little symbols. They should share one "voice" (stroke
  weight, corner style) so the set feels like one family.
- **Motion** — how things animate. Restrained motion feels serious; springy
  motion feels lively. Motion should *explain* (where did this come from?) more
  than decorate.

## 5. The decisions we locked (your calls)

| Question | Decision |
|---|---|
| What should it *feel* like? | A **warm, serious reading study** — leather chair, sharp side table, warm lamplight, wood. **Clean and disciplined**, *not* cosy-cottage. Warmth from **material & light**, not roundness → **minimal radius**. |
| Reading vs listening? | **Listening-first.** The act of being read to is the hero. |
| Appearance modes? | **One** polished theme per direction. **Warm light — not pure white.** |
| Library model? | **Merge** Links + Snippets into one filterable library. |
| Naming? | Open to a **new product name** and renaming "snippets"; each direction is its own **brand world**. |
| Motion? | **Restrained + a few signature moments** (the play→being-read transition, the highlight glide). |
| Shared-link lifetime? | **30 days** (today there is none) — surfaced in the UI as "expires in 30 days". |

## 6. The four directions

Three are different "serious rooms" (all listening-first, warm, minimal-radius);
the fourth is the deliberate, high-quality **opposite**.

| # | Name | Metaphor | Type | Accent | "Snippets" → |
|---|---|---|---|---|---|
| 1 | **Lectern** | Classic library / reading stand | Fraunces + Spectral (serif) | Brass on cream | *Passages* |
| 2 | **Atrium** | Modern gallery, lit from above | Sans + Source Serif | Clay on limestone | *Pieces* |
| 3 | **Carrel** | Private study desk / instrument | IBM Plex Serif + Mono | Amber "lamp" on paper | *Clippings* |
| 4 | **Galley** *(opposite)* | Raw galley proof — brutalist | Monospace + grotesque | Black/white, signal red | *Texts* |

Each direction ships as its own PR with: a full prototype, this discovery report,
and a direction-specific implementation report.

## 7. How the prototypes are built (and why you can trust the feel)

These are **real, runnable Next.js apps**, not static mockups — but the backend is
a **faithful mock** so we could move fast without wiring Supabase/Vertex/Gemini.
The mock deliberately reproduces *in-flight behavior*, because that's where "feel"
lives:

- **Network latency is simulated** — saving a link "scrapes" for ~850ms; archive/
  delete/share PATCHes take ~400–900ms; mutations are **optimistic** (the UI
  updates immediately, the card animates out) exactly like the real app.
- **TTS is a simulated audio clock.** There's no real audio, but a frame loop
  advances a playhead paragraph-by-paragraph at a real reading pace (~156 wpm),
  drives the **sentence highlight** and **follow-scroll**, and feeds the scrubber
  — so play / pause / seek / next / prev all behave as they will with real audio.
  (The real app estimates the spoken sentence the same way: Gemini returns no word
  timestamps, so position is inferred from elapsed time weighted by sentence
  length.)
- **Refine streams** token-by-token with a ~1.2s time-to-first-token, then
  auto-applies and persists — mirroring the real streaming LLM route.
- **Diverse markdown** (headings, bold/italic, links, inline code, code blocks,
  blockquotes, lists, an image) is rendered so you can judge the highlight over a
  real `.md` palette, not just plain paragraphs.

The data shapes mirror the real `LibraryItem` / share / payload types, so wiring
the chosen direction to the real backend later is mechanical.

## 8. What's intentionally deferred

Per the brief: tests, full backend integration, and CI-green are **out of scope
until we pick a direction.** The prototypes optimize for *exploration and feel*.
Once a direction (or a blend) is chosen, the plan is to integrate it into the
existing logic and backend and merge at full feature parity with green CI.
