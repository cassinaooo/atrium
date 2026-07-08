// Records the OFFLINE demo (landing showcase: "Flight, tunnel, dead zone?
// Download a passage to listen offline."). All real: tap Download (the SW
// warms text + audio + alignment into the offline cache), kill the network
// (the app's own offline banner appears), then play — narration + highlight
// with zero connectivity. Mirrors tests/integration/ui/offline-download.spec.ts.
//
// Run: node scripts/landing-demo/record-offline.mjs   (FINAL=1 for the 3× cut)
// Then: node scripts/landing-demo/produce-demo.mjs offline

import { slate, startCapture, BASE_URL } from "./lib.mjs";

const PASSAGE = `## II. What is Artificial Intelligence?

7. The concept of “intelligence” in AI has evolved over time, drawing on a range of ideas from various disciplines. While its origins extend back centuries, a significant milestone occurred in 1956 when the American computer scientist John McCarthy organized a summer workshop at Dartmouth University to explore the problem of “Artificial Intelligence,” which he defined as “that of making a machine behave in ways that would be called intelligent if a human were so behaving.” [5] This workshop launched a research program focused on designing machines capable of performing tasks typically associated with the human intellect and intelligent behavior.

8. Since then, AI research has advanced rapidly, leading to the development of complex systems capable of performing highly sophisticated tasks. [6] These so-called “narrow AI” systems are typically designed to handle specific and limited functions, such as translating languages, predicting the trajectory of a storm, classifying images, answering questions, or generating visual content at the user’s request. While the definition of “intelligence” in AI research varies, most contemporary AI systems—particularly those using machine learning—rely on statistical inference rather than logical deduction. By analyzing large datasets to identify patterns, AI can “predict” [7] outcomes and propose new approaches, mimicking some cognitive processes typical of human problem-solving. Such achievements have been made possible through advances in computing technology (including neural networks, unsupervised machine learning, and evolutionary algorithms) as well as hardware innovations (such as specialized processors). Together, these technologies enable AI systems to respond to various forms of human input, adapt to new situations, and even suggest novel solutions not anticipated by their original programmers. [8]

9. Due to these rapid advancements, many tasks once managed exclusively by humans are now entrusted to AI. These systems can augment or even supersede what humans are able to do in many fields, particularly in specialized areas such as data analysis, image recognition, and medical diagnosis. While each “narrow AI” application is designed for a specific task, many researchers aspire to develop what is known as “Artificial General Intelligence” (AGI)—a single system capable of operating across all cognitive domains and performing any task within the scope of human intelligence. Some even argue that AGI could one day achieve the state of “superintelligence,” surpassing human intellectual capacities, or contribute to “super-longevity” through advances in biotechnology. Others, however, fear that these possibilities, even if hypothetical, could one day eclipse the human person, while still others welcome this potential transformation. [9]

10. Underlying this and many other perspectives on the subject is the implicit assumption that the term “intelligence” can be used in the same way to refer to both human intelligence and AI. Yet, this does not capture the full scope of the concept. In the case of humans, intelligence is a faculty that pertains to the person in his or her entirety, whereas in the context of AI, “intelligence” is understood functionally, often with the presumption that the activities characteristic of the human mind can be broken down into digitized steps that machines can replicate. [10]

11. This functional perspective is exemplified by the “Turing Test,” which considers a machine “intelligent” if a person cannot distinguish its behavior from that of a human. [11] However, in this context, the term “behavior” refers only to the performance of specific intellectual tasks; it does not account for the full breadth of human experience, which includes abstraction, emotions, creativity, and the aesthetic, moral, and religious sensibilities. Nor does it encompass the full range of expressions characteristic of the human mind. Instead, in the case of AI, the “intelligence” of a system is evaluated methodologically, but also reductively, based on its ability to produce appropriate responses—in this case, those associated with the human intellect—regardless of how those responses are generated .

12. AI’s advanced features give it sophisticated abilities to perform tasks , but not the ability to think . [12] This distinction is crucially important, as the way “intelligence” is defined inevitably shapes how we understand the relationship between human thought and this technology. [13] To appreciate this, one must recall the richness of the philosophical tradition and Christian theology, which offer a deeper and more comprehensive understanding of intelligence—an understanding that is central to the Church’s teaching on the nature, dignity, and vocation of the human person. [14] III. Intelligence in the Philosophical and Theological Tradition Rationality

13. From the dawn of human self-reflection, the mind has played a central role in understanding what it means to be “human.” Aristotle observed that “all people by nature desire to know.” [15] This knowledge, with its capacity for abstraction that grasps the nature and meaning of things, sets humans apart from the animal world. [16] As philosophers, theologians, and psychologists have examined the exact nature of this intellectual faculty, they have also explored how humans understand the world and their unique place within it. Through this exploration, the Christian tradition has come to understand the human person as a being consisting of both body and soul—deeply connected to this world and yet transcending it. [17]`;

const [demoId] = await slate([
  { title: "Antiqua et Nova — on AI", body_markdown: PASSAGE },
  {
    title: "Maker's schedule, manager's schedule",
    body_markdown: "One reason programmers dislike meetings so much is that they're on a different type of schedule from other people.",
  },
]);

// The SW must control the page before Download can warm the cache — do the
// install + reload dance OFF CAMERA (a mid-take reload once read as a
// home-screen reset at ~0:01, owner's catch).
const cap = await startCapture("offline", {
  prepare: async (p) => {
    await p.goto(`${BASE_URL}/app`, { waitUntil: "networkidle" });
    await p.evaluate(() => navigator.serviceWorker.ready);
    if (!(await p.evaluate(() => !!navigator.serviceWorker.controller))) {
      await p.reload({ waitUntil: "networkidle" });
      await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
    }
  },
});
cap.marks.snippetId = demoId;
const { page, context, pause, tap, caption, armAudioHook, captureAudioStart } = cap;

/* --------------------------- open the passage ----------------------------- */
await page.goto(`${BASE_URL}/app`, { waitUntil: "networkidle" });
await page.getByText("Antiqua et Nova").waitFor({ timeout: 10000 });
await pause(1200);

await tap(page.getByTestId("snippet-card-link").filter({ hasText: "Antiqua" }).first());
await page.getByTestId("reader-overlay").waitFor();
await pause(1400);

/* ------------------------------- download --------------------------------- */
await caption("download a passage");
const dl = page.getByTestId("snippet-download");
await dl.waitFor({ timeout: 20000 });
await pause(900);
// Throttle while the cache warms so the progress % is on screen long enough
// to read — but only ~5s of it. downloadThroughput is BYTES/s (the payload is
// ~2.8MB of audio, so ~600KB/s ≈ 5s). The v4 bar freezing at 56% for 13s was
// NOT the throttle: a server-side TTS cache MISS synthesizes at ~1× realtime
// and stalls the bar regardless — PRE-WARM the cache before a take (fetch
// every ?seg=N once, or replay yesterday's passage verbatim).
const cdp = await context.newCDPSession(page);
await cdp.send("Network.enable");
await cdp.send("Network.emulateNetworkConditions", {
  offline: false, latency: 40, downloadThroughput: 600000, uploadThroughput: 250000,
});
await tap(dl);
await page.getByTestId("offline-downloading").waitFor({ timeout: 20000 });
await pause(2500); // the downloading state, readable (whole beat ≈ 5s)
await page.getByTestId("offline-available").waitFor({ timeout: 180000 });
await cdp.send("Network.emulateNetworkConditions", {
  offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
});
await pause(1400);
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
await pause(3000);
await caption("still reads to you :)");
await pause(3200);
await caption(null);
await pause(800); // a beat of clean reading, then the card (owner: title drop sooner)

/* ------------------------- closing tagline card --------------------------- */
// The title drop, matching the hero demo: the card fades in over the still-
// playing narration; the producer fades the audio out underneath it and
// swells the music back.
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
console.log("Next:     node scripts/landing-demo/produce-demo.mjs offline");
