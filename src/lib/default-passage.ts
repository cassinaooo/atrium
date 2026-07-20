import type { NewSnippet } from "./snippets-db";

// ─────────────────────────────────────────────────────────────────────────────
// DEFAULT PASSAGE — the single source of truth for the onboarding passage that
// is seeded into a brand-new user's Collection on their first sign-in (see
// src/lib/provision-user.ts). To change the onboarding copy, edit THIS constant
// and nothing else — it is the one and only place the text lives.
//
// It is a plain `NewSnippet` (title + body_markdown), so it flows through the
// exact same createSnippet() path as any user-authored passage: it renders in
// the reader overlay and is fully listenable via /api/snippets/[id]/tts.
//
// SCREENCAPS: the embedded figures live in `public/onboarding/*.png` (served at
// `/app/onboarding/*.png` under the basePath) and are captured at phone size,
// framed in Android phone chrome (status bar + nav bar) so each reads clearly as
// "a screenshot" rather than blending into the surrounding prose. Each image is
// attached to the END of its preceding paragraph (a single newline, NOT a blank
// line) on purpose: the reading pipeline drops a block with no spoken text
// (plan-reading.ts), so a *standalone* image would never render — riding on the
// preceding paragraph's segment makes the figure show while the stripped <img>
// contributes nothing to the spoken audio. A unit test
// (tests/unit/default-passage.test.ts) fails if a referenced asset is missing.
// ─────────────────────────────────────────────────────────────────────────────
export const DEFAULT_PASSAGE: NewSnippet = {
  // 'sample' marks the seeded row so analytics can tell the onboarding passage
  // apart (the sample-listening conversion funnel).
  origin: "sample",
  title: "How to use the app",
  body_markdown: `Welcome to Atrium 👋! This app is designed to amplify your reading experience by seamlessly integrating text and audio, letting you have the best of both worlds without skipping a beat.

## Listening to Passages

The audio helps you stay focused when you **can** be on your screen. The playing sentence is automatically highlighted so you can easily follow along at all times.

Sometimes, though, your eyes are needed elsewhere. Don't worry! Atrium **keeps reading to you in the background**. Give it a try by switching tabs or locking your screen.

Text, on the other hand, can be parsed at a glance. On the Passage screen, **every sentence is marked and playable instantly**. Try tapping a couple of sentences above or below to see how it works!

The **player** below lets you quickly seek to a sentence inside a paragraph. This is helpful to **go back** for a second listen of a sentence inside a paragraph, or to **jump ahead** if you got the gist of the current one. Try scrubbing the player timeline below! The app will automatically snap to the target sentence and highlight it for you. Release to start playing from that sentence.

## Saving Passages

To get a passage in, **press the "+" button on the home screen and paste your text in**. If the app can determine the formatting and structure of the content, it will convert it to a simplified format that's convenient for reading, known as Markdown, and let you make changes before saving.
![The + button highlighted on the home screen](/app/onboarding/home.png)

If you use **AI assistants** in your day-to-day, you can also use our native connector to ask them to upload passages for you. For visually impaired users especially, this makes it very easy to pull content from anywhere on your phone or computer into Atrium for a nice and accessible reading experience. **The app works with Claude, Gemini, ChatGPT and many other AI agents through the MCP protocol.** Check the Settings page for detailed integration instructions.

We support installing Atrium as a home screen app on your phone. On Android, this will also enable you to import passages by using the native share-to-app feature. More details on the Settings page.

## Editing and Refining Passages

At any point, you can go back to **edit a saved passage**. Our rich text editor has many shortcuts designed for editing passages, such as "jump to the last paragraph" or "expand selection to the end of the next sentence".
![The passage editor's shortcut dock highlighted](/app/onboarding/editor.png)

Try editing this passage to remove this paragraph by clicking on the pencil icon at the top of the page.

### Preparing Passages for Reading with AI

Sometimes the text you paste in can be garbled, due to the original text coming from a web page that mixes interactable elements with content, or from a malformed PDF file. Your text can also contain tables, code snippets or other elements that are difficult to listen to verbatim.

At the top of the Passage screen you will find a "Refine" button. The app will invoke an LLM with an optimized prompt and **convert these sections into text that's nice to listen to by interpreting hard-to-read sections**. It will preserve the existing prose at all times. If you're not happy with the refined text, use custom instructions to add your preferences to it!
![The Refine button highlighted at the top of the Passage screen](/app/onboarding/refine.png)

Test "Refine" and check what happens to the table below:

| Year | Employment Rate (%) |
|------|--------------------:|
| 2016 | 54.0                |
| 2026 | 58.2                |

You can always go back to the original markdown text at any time by clicking on "Revert to original".


We think this covers everything you need to know to enjoy the app. We think you should **try to add your favorite blog post to the app and give it a spin!**

### Pricing

Atrium is free to use for the first 2 weeks. After that we will charge you 9.99 USD per month for the existing features.

### Reach out

For now, Atrium is the work of a solo dev. For inquiries, support and feedback, reach out to cassiano@atriumreader.com. I'd love to hear from you.`,
};
