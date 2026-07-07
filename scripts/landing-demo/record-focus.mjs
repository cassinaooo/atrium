// Records the FOCUS demo (landing showcase: "Read and listen at the same
// time — the spoken sentence is in focus at all times"). All in-app:
// open a passage from home (the instant overlay), tap the first sentence,
// and let the sentence highlight walk short, famous prose while TIKTOK-STYLE
// word captions ride the narration (owner's call for this row — the medium
// performs the message).
//
// Content (owner's brief, round 2): an ICONIC film exchange — The Princess
// Bride's "Inconceivable!" / "you keep using that word" (a joke about word
// meaning, on a reading app). Short sentences, no em-dashes; the [sigh] tag is
// PERFORMED natively by the app's Gemini TTS (verified by transcription) —
// the visible tag + the acted delivery ARE the expressive-TTS showcase.
//
// Run: node scripts/landing-demo/record-focus.mjs   (FINAL=1 for the 3× cut)
// Then: node scripts/landing-demo/produce-demo.mjs focus

import { slate, startCapture, BASE_URL } from "./lib.mjs";

const PASSAGE = `The rope dropped away from the cliff face. Far below, the man in black was still climbing. Vizzini stared at him.

[gasp] "He didn't fall?" he shrieked. "Inconceivable!"

[sigh] "You keep using that word," said Inigo. "I do not think it means what you think it means."`;

const [demoId] = await slate([
  { title: "The cliffs of insanity", body_markdown: PASSAGE },
  {
    title: "In praise of idleness",
    body_markdown: "A great deal of harm is being done in the modern world by belief in the virtuousness of work.",
  },
]);

const cap = await startCapture("focus");
cap.marks.snippetId = demoId; // the producer must mix THIS passage's narration
const { page, pause, tap, caption, armAudioHook, captureAudioStart } = cap;

/* --------------------------- open the passage ----------------------------- */
await page.goto(`${BASE_URL}/app`, { waitUntil: "networkidle" });
await page.getByText("The cliffs of insanity").waitFor({ timeout: 10000 });
await pause(1200);

// Newest seed sorts first — select the demo passage by title, not position.
await tap(page.getByTestId("snippet-card-link").filter({ hasText: "cliffs of insanity" }).first());
await page.getByTestId("reader-overlay").waitFor();
await pause(1400);

/* -------------------- tap the first sentence — play ----------------------- */
await armAudioHook();
const first = page.locator('[data-sentence]', { hasText: "The rope dropped away" }).first();
await first.waitFor({ timeout: 10000 });
await caption("read and listen at the same time");
await pause(1800);
await caption(null); // the tiktok word captions own the run from here
await pause(350);
await tap(first);
await captureAudioStart();

/* ---------------- tiktok-style word captions, app-state driven ------------ */
// Driven by the REAL active sentence + audio clock, so the burned captions
// stay in sync with the narration the producer mixes in from the same clips.
await page.evaluate(async () => {
  // Montserrat 800 from the app origin (CSP font-src 'self').
  const face = new FontFace("Montserrat", "url(/app/__test__/landing-demo/fonts/montserrat-800.woff2)", { weight: "800" });
  await face.load();
  document.fonts.add(face);
});
await page.evaluate(() => {
  const box = document.createElement("div");
  box.id = "__tiktok";
  box.style.cssText =
    "position:fixed;left:50%;bottom:150px;transform:translateX(-50%);z-index:99997;" +
    "max-width:88%;text-align:center;pointer-events:none;" +
    "font:800 25px/1.25 Montserrat,-apple-system,sans-serif;color:#ffd83d;" +
    "-webkit-text-stroke:2.5px #000;paint-order:stroke fill;" +
    "letter-spacing:.01em;";
  document.body.appendChild(box);
  const audio = document.querySelector("audio");
  let sentence = "";
  let tStart = 0;
  let tEnd = 0;
  const CHUNK = 3; // words shown at once
  (function tick() {
    const el = document.querySelector('[data-active-sentence="true"]');
    const txt = el?.textContent?.trim() ?? "";
    const now = audio?.currentTime ?? 0;
    if (txt && txt !== sentence) {
      sentence = txt;
      tStart = now;
      // rough sentence duration estimate: chars → seconds (≈15 chars/s speech)
      tEnd = now + Math.max(1.2, txt.length / 15);
    }
    if (sentence) {
      const words = sentence.split(/\s+/);
      const chunks = [];
      for (let i = 0; i < words.length; i += CHUNK) chunks.push(words.slice(i, i + CHUNK).join(" "));
      const p = Math.min(0.999, Math.max(0, (now - tStart) / (tEnd - tStart)));
      box.textContent = chunks[Math.floor(p * chunks.length)] ?? "";
    }
    requestAnimationFrame(tick);
  })();
});

/* --------------------------- let it read (~20s) --------------------------- */
// One caption stream at a time (the same conflict the owner flagged on the
// landing video): the word captions run alone for the whole listen.
await pause(26000); // the whole exchange plays out — never cut a punchline

await cap.finish();
console.log("Next:     node scripts/landing-demo/produce-demo.mjs focus");
