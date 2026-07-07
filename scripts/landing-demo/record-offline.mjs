// Records the OFFLINE demo (landing showcase: "Flight, tunnel, dead zone?
// Download a passage to listen offline."). All real: tap Download (the SW
// warms text + audio + alignment into the offline cache), kill the network
// (the app's own offline banner appears), then play — narration + highlight
// with zero connectivity. Mirrors tests/integration/ui/offline-download.spec.ts.
//
// Run: node scripts/landing-demo/record-offline.mjs   (FINAL=1 for the 3× cut)
// Then: node scripts/landing-demo/produce-demo.mjs offline

import { slate, startCapture, BASE_URL } from "./lib.mjs";

const PASSAGE = `The sea had jeeringly kept his finite body up, but drowned the infinite of his soul. Not drowned entirely, though. Rather carried down alive to wondrous depths, where strange shapes of the unwarped primal world glided to and fro before his passive eyes.

So, in the end, the ocean gives back what it takes — changed, and quieter, and strange.`;

await slate([
  { title: "Deep reading, no signal", body_markdown: PASSAGE },
  {
    title: "Maker's schedule, manager's schedule",
    body_markdown: "One reason programmers dislike meetings so much is that they're on a different type of schedule from other people.",
  },
]);

const cap = await startCapture("offline");
const { page, context, pause, tap, caption, armAudioHook, captureAudioStart } = cap;

/* ------------------ open the passage, take SW control --------------------- */
await page.goto(`${BASE_URL}/app`, { waitUntil: "networkidle" });
await page.getByText("Deep reading, no signal").waitFor({ timeout: 10000 });
// The SW must control the page before Download can warm the cache.
await page.evaluate(() => navigator.serviceWorker.ready);
await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
await page.reload({ waitUntil: "networkidle" });
await pause(1200);

await tap(page.getByTestId("snippet-card-link").filter({ hasText: "Deep reading" }).first());
await page.getByTestId("reader-overlay").waitFor();
await pause(1400);

/* ------------------------------- download --------------------------------- */
await caption("download a passage");
const dl = page.getByTestId("snippet-download");
await dl.waitFor({ timeout: 20000 });
await pause(900);
await tap(dl);
await page.getByTestId("offline-available").waitFor({ timeout: 90000 });
await pause(1200);
await caption(null);

/* ------------------------------ go offline -------------------------------- */
// Both layers, like the spec: setOffline flips navigator.onLine (the app's
// offline banner appears — the honest visual), route-abort kills the SW's own
// network so playback truly comes from the cache.
await context.setOffline(true);
await context.route("**/*", (r) => r.abort());
await caption("no signal :(");
await pause(2200);

/* --------------------------- play — fully offline ------------------------- */
await armAudioHook();
const firstSentence = page.locator("[data-sentence]").first();
await tap(firstSentence);
await captureAudioStart();
await caption(null);
await pause(3500);
await caption("still reads to you :)");
await pause(3500);
await caption(null);
await pause(6000);

await cap.finish();
console.log("Next:     node scripts/landing-demo/produce-demo.mjs offline");
