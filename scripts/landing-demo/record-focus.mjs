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

// Five paragraphs so the text FILLS the reading view (owner's note — three left
// the screen half-empty). The joke lands in ¶3; ¶4–5 continue the scene from
// the source, and the narration fades out over them under the title card.
const PASSAGE = `The rope dropped away from the cliff face. Far below, the man in black was still climbing. Vizzini stared at him.

[gasp] "He didn't fall?" he shrieked. "Inconceivable!"

[sigh] "You keep using that word," said Inigo. "I do not think it means what you think it means."

"Whoever he is," said Vizzini, "he has seen us with the Princess, and must therefore die. Catch up when he is dead."

Inigo waited alone at the cliff edge, watching the climber inch upward. He would duel the man in black left-handed. It was the only way he could be satisfied.`;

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

// Captions are POST-BURNED from word-level timestamps (align-captions.mjs);
// no in-page overlay — a stale one here once DOUBLED the captions.

/* ----------------------------- let it read -------------------------------- */
// One caption stream at a time (the same conflict the owner flagged on the
// landing video): the word captions run alone for the whole listen.
//
// The card is cued by PLAYBACK STATE, not a stopwatch (owner: fade right after
// "…you think it means"): when the paragraph AFTER the punchline (seg-3, one
// track per paragraph) becomes the active one, the punchline has just finished.
await page.waitForFunction(
  () => {
    const el = document.querySelector('[data-active-sentence="true"]');
    const seg = el?.closest('[data-testid^="seg-"]')?.dataset.testid;
    return seg ? Number(seg.slice(4)) >= 3 : false;
  },
  null,
  { timeout: 60000, polling: 100 },
);

/* ------------------------- closing tagline card --------------------------- */
// The title drop: the card fades in the moment the punchline lands; the
// producer fades the still-playing narration out underneath it (the script
// audibly continues into ¶4) and brings the music in with the card.
cap.mark("endCard");
await page.evaluate(() => {
  const card = document.createElement("div");
  card.style.cssText =
    "position:fixed;inset:0;background:#fdfaf7;z-index:100001;display:flex;" +
    "flex-direction:column;align-items:center;justify-content:center;gap:14px;" +
    "opacity:0;transition:opacity .9s ease;";
  card.innerHTML =
    "<div style=\"font:600 38px Georgia,'Source Serif 4',serif;color:#262219\">Atrium</div>" +
    "<div style=\"font:400 17px Georgia,'Source Serif 4',serif;color:#6b6255\">" +
    "<span style='color:#a75e0c'>Listen</span> to the things you meant to read.</div>";
  document.body.appendChild(card);
  requestAnimationFrame(() => (card.style.opacity = "1"));
});
await pause(3600);

await cap.finish();
console.log("Next:     MUSIC_MODE=end node scripts/landing-demo/produce-demo.mjs focus");
