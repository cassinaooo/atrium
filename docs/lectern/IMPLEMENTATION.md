# Lectern — Implementation report

> **Companion document:** [← Discovery (shared rationale)](../DISCOVERY.md)
>
> Read the discovery report first for *why the app exists* and the decisions we
> locked. This report covers *how Direction 1 — Lectern — interprets them*, screen
> by screen, with the design reasoning spelled out for a non-designer.

---

## The idea in one line

**Lectern** is the *classic library* interpretation: a wood-panelled study with a
brass reading stand. "Lectern" also means the stand you're *read to* from
(lectures, recitation) — which is exactly the listening-first promise. Saved
things live on a **Shelf**; pasted text is a **Passage**; settings are your
**Study**.

## The design system, and why each choice

| Lever | Choice | Why |
|---|---|---|
| **Display type** | **Fraunces** | An "old-style" serif with gentle ink-trap detailing and optical sizing. It looks *bookish and characterful* at large sizes — the voice of a title page. |
| **Body / reading type** | **Spectral** | A serif designed for screens and long reading; warm, even colour on the page, comfortable at 17–18px. |
| **Accent** | **Brass** `#97742f` | The metal of a reading lamp and a lectern's fittings. Used only for *actions* and the *active state*, so the eye always knows where the controls are. |
| **Paper** | Warm cream `#ede4d2` (never pure white) | Pure white glares; a warm paper tone is what a well-lit study actually looks like, and it's easier on the eyes for long reading. A faint dotted "grain" adds material texture without noise. |
| **Destructive** | **Oxblood** `#7a2e2e` | A deep, serious red — a leather-bound warning, not an alarm. |
| **Corner radius** | **3px** (near-square) | Per your direction: warmth comes from *material and light*, not roundness. Sharp corners read disciplined and serious. |
| **Dividers** | Thin **brass/hairline rules**, often with a small ❧/❦ flourish | The typographic furniture of a printed book — section rules instead of heavy boxes. |
| **Motion** | Restrained; signature moment = the **lamplight highlight** gliding sentence to sentence | Calm by default, with one crafted moment that *is* the product. |

The whole thing is laid out for the **344px Fold-closed screen**: a sticky
masthead with the **Lectern** wordmark + your avatar, a scrolling single column,
and — within thumb reach — a **bottom tab bar** (Shelf / Shared / Archive /
Study) with the **player docked just above it**.

---

## The library (the Shelf)

![Library](../shots/lectern/01-library.png)

The merged shelf. **Links and pasted Passages live together**, told apart by a
small `ARTICLE` / `PASSAGE` tag and by their thumbnail: links show the article's
image; **items without a thumbnail fall back to a brass monogram glyph** (❦ for
an article, ¶ for a passage) so the column never looks broken. It's a single
unbroken shelf — no type filter and no top tabs, keeping all navigation at the
bottom for one-handed reach.

Note the **brass play ring on every card** — this is the listening-first move:
you can start *being read to* straight from the shelf without opening anything.
Tapping the card body opens the reading room; the `⋯` opens actions. A brass
compose button (bottom-right, above the player area) writes a new Passage.

**Loading** uses a warm shimmer skeleton that matches the card silhouette, so the
layout doesn't jump when content arrives:

![Loading](../shots/lectern/02-library-loading.png)

---

## Actions: share, archive, delete

Card actions live in the `⋯` overflow menu (swipe was removed in the real app
because it fought iOS gestures — we kept it gone):

![Card menu](../shots/lectern/03-card-menu.png)

**Archive** is one tap (optimistic — the card animates out immediately while the
save happens in the background). **Delete** is gated by a confirm dialog, because
it's the only irreversible action:

![Delete confirm](../shots/lectern/06-delete-confirm.png)

**Share** opens a bottom sheet: recent recipients as one-tap brass-ringed avatars,
or an email field. The copy makes the **30-day lifetime** explicit, and explains
the claim-on-signup behaviour:

![Share sheet](../shots/lectern/04-share-sheet.png)
![Share sent](../shots/lectern/05-share-sent.png)

---

## The reading room — the heart of it

![Reading view](../shots/lectern/07-reading.png)

Title in Fraunces, a quiet meta line (listen time, source), then the two actions
that matter: a **brass "Listen"** (the hero) and a ghost **"Refine."** The piece
is *cued in the player the moment you arrive* — listening-first means the audio is
always one tap from playing.

### The signature moment: lamplight highlight + follow-scroll

When it's reading, the **currently-spoken sentence is lit like warm lamplight**,
its neighbours dimmed, and the view eases to keep the active line about a third of
the way down — you can look up, look back, and never lose your place.

![Playing](../shots/lectern/08-reading-playing.png)

The brief asked specifically that the highlight **not look atrocious over a real
markdown palette.** Here it is gliding over a **blockquote and list**, and over a
**hyperlink** — the brass link stays legible *inside* the amber, and the dark code
block sits comfortably in the warm page:

![Highlight over blockquote/list](../shots/lectern/09-reading-highlight-quote.png)
![Highlight over a link](../shots/lectern/09b-reading-highlight-link.png)

The persistent **MiniPlayer** (docked above the tab bar) carries play/pause,
prev/next passage, a brass scrubber, and "Passage k of n". Seeking, pausing and
resuming all behave against the simulated audio clock exactly as they will with
real audio:

![Paused](../shots/lectern/10-reading-paused.png)

### Refine — cleaning text for the ear

Refine is inline, never a separate screen. It explains its contract (repairs
pasted text, **keeps the author's words**), then streams the result token-by-token
with a brass caret, and auto-saves:

![Refine panel](../shots/lectern/11-refine-panel.png)
![Refine streaming](../shots/lectern/12-refine-streaming.png)

Once applied, the reading view shows the refined text with a one-tap **Revert** to
the original — refinement is always reversible.

---

## Editing a Passage

A focused editor: a Fraunces title field, a Write/Preview toggle, and the same
warm prose palette in preview so what you write is what you'll hear and read.

![Edit — write](../shots/lectern/13-edit-write.png)
![Edit — preview](../shots/lectern/14-edit-preview.png)

---

## Settings (your Study), Archive, Shared

Settings keeps the real app's thoughtful notification model: a **status line**
(On / Off / Blocked / Muted) makes the effective state legible, and the OS prompt
only fires on **Save**, never on toggle.

![Settings](../shots/lectern/15-settings.png)

Archive holds set-aside reading with one-tap **Restore** (restores to the *top* of
the shelf, matching the real app). The Shared tab shows incoming shares with the
sender, a preview-listen ring, and the **"expires in N days"** countdown:

![Archive](../shots/lectern/16-archive.png)
![Shared with me](../shots/lectern/17-shared.png)

---

## Landing & login

A landing page for the soon-to-come marketing site, in the same voice: a confident
serif promise and the three pillars (listen-first, faithful refine, quietly
shared).

![Landing](../shots/lectern/18-landing.png)
![Login](../shots/lectern/19-login.png)

Links open in the same reading room (the original is one tap away), so *everything*
in your library is listenable:

![Link reading view](../shots/lectern/20-reading-link.png)

---

## Where the bodies are buried (mock vs real)

- **Faithful:** optimistic mutations + simulated latency, streaming refine,
  the audio clock driving highlight/scrub/seek, diverse-markdown rendering,
  data shapes mirroring the real types, the 30-day TTL in the share UI.
- **Mocked away:** real Supabase/auth, real Vertex TTS audio (a clock stands in),
  real Gemini refine (a deterministic clean-up stands in), Web Push delivery.
- **Integration later:** swap `src/proto/mock/*` for the real API calls; the
  components bind to the same shapes. The 30-day TTL needs an `expires_at` column
  on `shares` + a filter (noted for the integration PR).

## Files of note

```
src/proto/mock/        # shared, design-agnostic behavior harness (all 4 directions)
  store.tsx            #   optimistic store + simulated latency
  player.tsx           #   simulated audio clock (highlight/scrub engine)
  markdown.ts          #   render + sentence-wrapping for the highlight
  refine.ts            #   streaming LLM stand-in
  seed.ts / content.ts #   library data + diverse-markdown article
src/app/_components/    # Lectern's components (Shell, ReadingView, MiniPlayer, …)
src/app/globals.css     # the Lectern design system (tokens, prose, highlight)
scripts/shots.mjs       # captures every state at the Fold-closed viewport
```
