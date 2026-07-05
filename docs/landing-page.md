# Atrium — landing page copy (prototype)

> **Status:** copy prototype for review. This is the *words*, not the built page.
> Layout notes are in _italics_. Each demo is a **described storyboard placeholder**
> — we build the real screen recordings after this copy is approved, starting with
> the patio11 blog-post demo.
>
> **What Atrium actually is (grounded in the app):** a private reading room that
> reads your text aloud — with the words lit up as they're spoken. You save text
> you mean to read (paste it, write it, or share it in), and Atrium reads it to you
> paragraph by paragraph while highlighting the sentence being spoken and scrolling
> to follow along. It plays in the background and on the lock screen, remembers
> where you stopped, and works offline once downloaded. It's a PWA — it installs
> like an app on Android, iPhone (iOS 17.1+), and desktop Chrome.

---

## 1 · Hero

### Tagline

**Primary (shipping today, on login + PWA):**

> ## A quiet place to read — and be read to.

**Supporting line:**

> Save what you mean to read. Then follow along as it's read aloud — every
> sentence lit as it's spoken.

**Alternate taglines** _(for discussion — see the rationale note on the PR):_

| # | Line | Angle |
|---|------|-------|
| A | A quiet place to read — and be read to. | Calm / literary (current) |
| B | Paste it. Press play. | The actual gesture; punchy |
| C | Listen to the things you meant to read. | The Pocket / backlog angle |
| D | Follow along, out loud. | Leads with the differentiator |
| E | The long read, out loud. | Long-form focus |

_Layout: centered wordmark + mark, tagline in Source Serif 4, one supporting line,
a single **Continue with Google** button. Warm paper, graphite ink, one bronze
accent — the same surface as the app._

---

## 2 · What it does — the three things

_Layout: three short columns/blocks under the hero. Sans headings, calm copy,
tight bullets._

### ▶ Listen — and actually follow along

Atrium turns text into speech and **lights up each sentence as it's read**, dimming
the rest and scrolling to keep your place. It's the difference between half-hearing
a page and *reading it with your ears*.

- Natural-sounding narration, paragraph by paragraph
- The spoken sentence is highlighted; the view follows on its own
- Plays in the **background and on your lock screen** — pocket it and keep listening
- **Continue where you left off** — Atrium remembers the last line you heard

### ✦ Capture — paste it, and it's ready

Anything that's too long for right now goes in with one paste. Bold, headings,
lists and links survive the paste; Atrium keeps the formatting and gets it ready to
be spoken.

- Paste or write text, or **share it in** from another app
- **Refine** quietly repairs messy paste artifacts and reads code sensibly —
  it *never rewrites your words* (the app respects the source)
- **Download to read offline** — the whole passage, audio and highlight included
- Your library stays private; archive and restore anything, nothing is ever lost

### ☍ Keep it — yours, and shareable

Atrium is a calm, personal shelf — not a feed, not a social network. When one piece
is worth passing on, send it to **one person, by email**.

- One warm, single-column reading room — no ads, no algorithm
- **Share a passage with a friend**; it waits in their stack until they sign in
- **Installs like an app** on Android, iPhone (iOS 17.1+) and desktop Chrome
- **Built to work with VoiceOver and TalkBack** — the flow is spoken and reachable
  by ear

---

## 3 · Save text to be listened to

_Layout: a stack of alternating showcase rows. Each row: a **pain prompt** and copy
on the **left**, the **demo (screen recording)** on the **right**. On a narrow
screen they stack, prompt first. We polish the **first** demo (patio11) before
building the others._

---

### 3.1 · The long read you'll never sit still for

**Left — pain prompt & copy**

> Found a really interesting post or paper but can't be on your screen right now?
> Paste it in and let Atrium read it to you in the background.

That brilliant essay, that dense paper, that thread everyone's quoting — you *mean*
to read it. Then the tab dies three days later, unread. Paste the text into Atrium
and it becomes something you can listen to on the walk, at the sink, on the train —
and still follow every line.

**Right — demo (storyboard placeholder)** 🎬 _(this is the one we polish first)_

> _Screen recording, portrait, Fold-6 width. Generic social-timeline mock (NOT
> real X/Twitter chrome — neutral avatars, no branding):_
> 1. User scrolls a generic timeline and stops on a shared link:
>    **"The optimal amount of fraud is non-zero" — patio11**.
> 2. Taps it; the article opens; user scrolls a little — it's clearly long.
> 3. User selects all and **copies the text**.
> 4. Switches to **Atrium**, taps compose, **pastes** — the formatting lands clean.
> 5. Taps **Listen**. Narration starts; the **first sentence lights up** and the
>    view begins to follow. User locks the phone — audio keeps playing.

---

### 3.2 · When plain reading won't hold still

**Left — pain prompt & copy**

> Eyes slide off the page? Read *and* listen at the same time — the spoken sentence
> lit up so your attention has a rail to hold.

For a lot of us — ADHD or just a busy head — silent reading is a slog and audio
alone drifts past. Atrium does **both at once**: it reads aloud *and* lights the
exact sentence being spoken, so your eyes and ears pull in the same direction. It's
a quiet, steady spotlight doing the work of holding your place.

**Right — demo (storyboard placeholder)** 🎬

> _Close-up of the reading view while playing: the lit sentence in the bronze
> highlight, neighbours dimmed, the page easing upward to keep the line a quarter
> down the screen. Maybe a second beat showing a dense paragraph being tracked
> sentence by sentence._

---

### 3.3 · A new home for everything you saved to read

**Left — pain prompt & copy**

> Lost your read-it-later app? Bring your backlog somewhere calm — and this time,
> listen your way through it.

If your saved-reading pile went homeless, Atrium is a quiet place to land it — with
one difference: here the backlog is something you can **listen** through, not just
another list to feel guilty about. Paste an article in (or share it straight from
your browser) and press play.

> **Honest note (for the page's tone, not necessarily copy):** Atrium reads *your
> pasted text*, not a live URL. Saved **links** open in the browser; **passages**
> (text you paste or share in) are what get read aloud. See the PR note — this
> shapes how hard we lean on "Pocket replacement."

**Right — demo (storyboard placeholder)** 🎬

> _User shares an article from a mobile browser via the OS share sheet → **Atrium**
> appears as a target → a new passage opens pre-filled → **Listen**. Shows the
> capture-from-anywhere path, not just copy/paste._

---

### 3.4 · Reading time, in the cracks of the day

**Left — pain prompt & copy**

> Commute, dishes, a walk around the block — the day is full of time your eyes are
> busy but your ears are free.

Atrium is built for the pocket. Start a passage, lock the screen, and it keeps
reading with **lock-screen play/pause and skip** like any podcast — gapless between
paragraphs, so a backgrounded phone never drops the thread.

**Right — demo (storyboard placeholder)** 🎬

> _Phone locks; the lock screen shows Atrium's now-playing with the passage title
> and transport controls; user taps play/pause and skip from the lock screen; audio
> continues seamlessly across paragraphs._

---

### 3.5 · Take it where there's no signal

**Left — pain prompt & copy**

> Flight, tunnel, dead zone? Download a passage first and read — and listen — with
> no connection at all.

Tap **Download** and Atrium tucks the whole passage away: text, audio, and the
sentence highlight. On the plane or underground it reads exactly as it does online —
no spinner, no signal required.

**Right — demo (storyboard placeholder)** 🎬

> _User taps **Download** on a passage (progress fills); toggle the device to
> airplane mode; reopen the passage; press **Listen** — full playback and
> follow-along highlight, offline._

---

### 3.6 · Worth passing on

**Left — pain prompt & copy**

> Read something a friend has to hear? Send it to them — one piece, one person, no
> feed.

When a passage is too good to keep, share it by email. It lands in their Atrium the
next time they sign in — their own copy to listen to, no account required up front.
Quiet and human-scale, the way sharing used to feel.

**Right — demo (storyboard placeholder)** 🎬

> _User opens a card's ⋯ menu → **Share** → picks a recent recipient (or types an
> email) → sent. Cut to the recipient's **Inbox** tab, the shared passage waiting,
> and they press **Listen**._

---

### 3.7 · Made to be heard — including with a screen reader

**Left — pain prompt & copy**

> Read by ear? Atrium is built to work with **VoiceOver** and **TalkBack** — bring
> your text in, press Listen, and control playback without needing the screen.

Atrium's whole job is turning text into audio, which makes it a natural fit if you
already navigate by ear. It's built on real, labelled structure — so a screen reader
carries you through the flow: opening a passage **announces the title and moves
focus** into the reader, playback **speaks its state** ("playing," "paused," which
paragraph), the scrubber reads out **"2:22 of 5:00,"** and every control has a name.
The payoff — your saved text, read aloud — is reachable without a single glance.

**Right — demo (storyboard placeholder)** 🎬

> _Screen-recording with VoiceOver (or TalkBack) audio captions on: focus lands on
> the passage title as the reader opens and announces **"Reading: {title}"**; swipe
> to **Listen** and double-tap; the player announces **"Playing"** and the current
> paragraph; drag the scrubber and hear **"2:22 of 5:00."** No visual reliance._

---

## 4 · Close / call to action

_Layout: a final quiet band. Wordmark, one line, one button._

> ### Something to read to you.
>
> Save what you mean to read. Press play. Follow along.

**Continue with Google**

---

## Appendix — feature-claim validation (working notes, not page copy)

Kept here so the copy stays honest. Full rationale + open questions are on the PR
thread.

| Use case / claim | In the app? | How it's handled in the copy |
|---|---|---|
| Listen to long-form blog posts / papers | ✅ via **paste** | Lead showcase (3.1). Framed as paste-the-text, matching the storyboard. |
| Read + listen together (ADHD / deep focus) | ✅ **the hero feature** | Its own showcase (3.2) + lead benefit. Strongest, most defensible angle. |
| A home for read-it-later refugees (Pocket) | ⚠️ **partial** | Showcase 3.3, softened. Atrium reads *pasted text*, not live URLs; saved links open in the browser. Flagged for your call on how hard to lean in. |
| Background / commute listening | ✅ | Showcase 3.4 (lock-screen, gapless). |
| Offline listening | ✅ | Showcase 3.5. |
| Refine for listening | ✅ **but never rewrites** | Framed as "repairs paste artifacts + reads code," not an AI summarizer. |
| Continue where you left off | ✅ | Called out in §2. |
| Share with friends | ✅ | Showcase 3.6. |
| Multi-platform | ✅ **as a PWA** | "Installs like an app" (Android / iOS 17.1+ / desktop Chrome). Not native apps. |
| **Listen to books / audiobooks** | ❌ **not supported** | **Dropped.** No EPUB/book import, no chapters; passages are pasted text. Recommend not claiming "audiobooks." |
| Screen-reader use (VoiceOver / TalkBack) | ✅ **now claimable, scoped** | Showcase 3.7 + §2. Audit blockers (silent overlay, no live regions, unlabelled controls) **closed by PR #181**; flow now announces + focus-moves + speaks playback. Claim scoped to VoiceOver/TalkBack. |
| Low-vision (contrast / large text) | ⚠️ **partial — do NOT claim** | Zoom re-enabled + focus ring added (#181), but **contrast (audit finding 6) is deferred / still sub-AA**. Copy makes **no** low-vision or "fully accessible" claim — screen-reader angle only. |
| On-device screen-reader pass | ⏸ **not yet confirmed** | Audit fixed the *code* findings but recommended a hands-on VoiceOver+TalkBack pass before marketing. Wording is "**built to work with**" (design intent), not "certified/tested." See PR note. |
