import type { LibraryItem } from "./types";

// In the merged-library model everything is readable & listenable. Text items use
// their own markdown (refined when present); link items get a short synthesized
// article body so the reading room is never empty and the original stays one tap
// away. (At real-backend integration this is where extracted article text lands.)
export function readingMarkdown(item: LibraryItem): string {
  if (item.type === "text") return item.refinedMarkdown ?? item.bodyMarkdown ?? "";

  const ex = item.excerpt || "A saved article.";
  return [
    `${ex}`,
    ``,
    `This is the readable version Lectern keeps for listening. Press play and the room will read it to you, sentence by sentence, at a calm pace.`,
    ``,
    `The full piece lives at its source. When you'd rather use your eyes, [open the original](${item.url}) — otherwise, settle in and let it be read aloud.`,
  ].join("\n");
}
