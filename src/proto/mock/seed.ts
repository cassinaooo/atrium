import type { LibraryItem, ReceivedShare, NotificationType } from "./types";

const DAY = 86_400_000;
const now = 1_750_000_000_000; // fixed epoch so screenshots are deterministic

// A deliberately DIVERSE markdown sample so we can prove the TTS highlight reads
// well over headings, bold/italic, inline code, code blocks, blockquotes, links,
// lists and images. This is the article opened in the reading view.
export const SAMPLE_ARTICLE = `# The quiet craft of reading aloud

For most of human history, reading *was* reading aloud. Silent reading is the
historical anomaly — Augustine famously marveled that Ambrose could read
**without moving his lips**. We have since trained ourselves into silence, and
gained speed, but we have lost something too.

## What the voice restores

When a sentence is spoken, its structure becomes audible. A clause that the eye
skims is, to the ear, a small act of suspense. Consider how punctuation behaves
differently in each mode:

- The comma becomes a breath.
- The em dash — like this one — becomes a turn of the head.
- The period becomes a settling.

> A text read aloud cannot be skimmed. It insists on its own tempo, and in doing
> so it returns the reader to the writer's pace.

### A note on attention

There is a measurable cost to context-switching. The function below is the
canonical illustration that programmers pass around:

\`\`\`js
function readAloud(sentence, voice) {
  return voice.speak(sentence.trim());
}
\`\`\`

Notice that \`sentence.trim()\` does the quiet, unglamorous work. Most good design
is like that — a \`trim()\` you never see.

## Where to go next

If this idea interests you, the two best starting points are Maryanne Wolf's
*Proust and the Squid* and the older but lovely essay collection at
[the public-domain archive](https://example.com/reading). Both argue, in their
own way, that the reading brain is **made, not born** — and that how we read
shapes what we become.

![A reading lamp on a wooden desk](/proto/covers/reading-lamp.svg)

The lamp stays on. The page waits. Press play, and let the room read to you.`;

const REFINED_ARTICLE = SAMPLE_ARTICLE; // refine flow streams a cleaned variant at runtime

export const SEED_ITEMS: LibraryItem[] = [
  {
    id: "t1",
    type: "text",
    title: "The quiet craft of reading aloud",
    bodyMarkdown: SAMPLE_ARTICLE,
    refinedMarkdown: null,
    createdAt: now - 2 * DAY,
    archivalStatus: "active",
    wordCount: 268,
    durationSec: 134,
    position: 1,
  },
  {
    id: "l1",
    type: "link",
    title: "Why we sleep: the new science of rest and dreams",
    url: "https://www.theatlantic.com/science/why-we-sleep",
    host: "theatlantic.com",
    coverUrl: "/proto/covers/cover-night.svg",
    faviconColor: "#b8472f",
    excerpt:
      "A sweeping look at the biology of sleep and why a third of our lives is anything but idle.",
    createdAt: now - 4 * 3600_000,
    archivalStatus: "active",
    wordCount: 3400,
    durationSec: 1180,
    position: 2,
  },
  {
    id: "l2",
    type: "link",
    title: "The case for slow productivity",
    url: "https://calnewport.com/slow-productivity",
    host: "calnewport.com",
    coverUrl: null, // no thumbnail -> glyph fallback
    faviconColor: "#2f6db8",
    excerpt: "Doing fewer things, at a natural pace, with an obsession for quality.",
    createdAt: now - 1 * DAY,
    archivalStatus: "active",
    wordCount: 1900,
    durationSec: 690,
    position: 3,
  },
  {
    id: "t2",
    type: "text",
    title: "Notes from the Dune appendix",
    bodyMarkdown:
      "## On the Litany Against Fear\n\nI must not fear. Fear is the mind-killer. Fear is the little-death that brings total obliteration.\n\nI will face my fear. I will permit it to pass over me and through me. And when it has gone past, I will turn the inner eye to see its path.\n\nWhere the fear has gone there will be nothing. **Only I will remain.**",
    refinedMarkdown: null,
    createdAt: now - 2 * DAY - 3600_000,
    archivalStatus: "active",
    wordCount: 86,
    durationSec: 41,
    position: 4,
  },
  {
    id: "l3",
    type: "link",
    title: "An oral history of the typewriter",
    url: "https://www.newyorker.com/culture/typewriter",
    host: "newyorker.com",
    coverUrl: "/proto/covers/cover-type.svg",
    faviconColor: "#1a1a1a",
    excerpt: "The machine that taught the hand to think at the speed of speech.",
    createdAt: now - 3 * DAY,
    archivalStatus: "active",
    wordCount: 2600,
    durationSec: 940,
    position: 5,
  },
  {
    id: "l4",
    type: "link",
    title: "Field guide to warm light",
    url: "https://kottke.org/warm-light",
    host: "kottke.org",
    coverUrl: "/proto/covers/cover-lamp.svg",
    faviconColor: "#a6772e",
    excerpt: "Why 2700K feels like home and daylight feels like an office.",
    createdAt: now - 5 * DAY,
    archivalStatus: "active",
    wordCount: 1200,
    durationSec: 430,
    position: 6,
  },
  {
    id: "t3",
    type: "text",
    title: "Meeting notes — Q3 reading group",
    bodyMarkdown:
      "## Agenda\n\n1. Finish *The Overstory*\n2. Pick next title\n3. Schedule the long-form night\n\nConsensus formed around a non-fiction pick. **Action:** circulate three options before Friday.",
    refinedMarkdown: null,
    createdAt: now - 6 * DAY,
    archivalStatus: "active",
    wordCount: 38,
    durationSec: 18,
    position: 7,
  },
  // an archived item, for the Archive screen
  {
    id: "l5",
    type: "link",
    title: "How to read a book (and finish it)",
    url: "https://example.com/how-to-read",
    host: "example.com",
    coverUrl: "/proto/covers/cover-book.svg",
    faviconColor: "#3a7d44",
    excerpt: "The Adler method, condensed.",
    createdAt: now - 9 * DAY,
    archivalStatus: "archived",
    wordCount: 2100,
    durationSec: 760,
    position: 8,
  },
];

export const SEED_SHARES: ReceivedShare[] = [
  {
    id: "s1",
    senderName: "Marcus",
    status: "received",
    createdAt: now - 3600_000,
    expiresAt: now - 3600_000 + 30 * DAY,
    item: {
      id: "share-1",
      type: "link",
      title: "The library of Babel, revisited",
      url: "https://example.com/babel",
      host: "example.com",
      coverUrl: "/proto/covers/cover-book.svg",
      faviconColor: "#6e2b2b",
      excerpt: "Borges' infinite library as a model for the modern feed.",
      createdAt: now - 3600_000,
      archivalStatus: "active",
      wordCount: 1600,
      durationSec: 580,
      position: 1,
    },
  },
  {
    id: "s2",
    senderName: "Aly",
    status: "received",
    createdAt: now - 2 * DAY,
    expiresAt: now - 2 * DAY + 30 * DAY,
    item: {
      id: "share-2",
      type: "text",
      title: "A passage worth hearing",
      bodyMarkdown:
        "She read the way other people listened to music — wholly, with her whole body, forgetting the room.\n\n**Send this one to someone who reads like that.**",
      refinedMarkdown: null,
      createdAt: now - 2 * DAY,
      archivalStatus: "active",
      wordCount: 26,
      durationSec: 12,
      position: 2,
    },
  },
];

export { REFINED_ARTICLE };

export const NOTIFICATION_TYPES: NotificationType[] = [
  {
    key: "shared",
    label: "Shared with you",
    description: "When a friend sends you something to read or hear.",
  },
];

export const RECENT_RECIPIENTS = [
  { name: "Marcus", email: "marcus@example.com", color: "#6e2b2b" },
  { name: "Aly", email: "aly@example.com", color: "#2f6db8" },
  { name: "Jordan", email: "jordan@example.com", color: "#3a7d44" },
];
