// Simulated "Refine with LLM" stream. The real route streams cleaned reading
// markdown from Gemini (~1.2s to first token, then ~0.5-1x realtime), preserving
// the author's words. Here we stream a lightly-cleaned variant of the source so
// the inline streaming UX is faithful.

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cleanForReading(source: string): string {
  return source
    .split("\n")
    .filter((line) => !line.trim().startsWith("![")) // drop standalone images
    .join("\n")
    .replace(/```[\s\S]*?```/g, "[code block: a small JavaScript function.]") // narrate code
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface RefineHandlers {
  onChunk: (delta: string) => void;
  onDone: (full: string) => void;
  signal?: AbortSignal;
}

// Streams the refined text in word-group deltas, mimicking real token streaming.
export async function refineStream(
  source: string,
  _instructions: string,
  { onChunk, onDone, signal }: RefineHandlers,
): Promise<void> {
  const target = cleanForReading(source);
  await delay(1200); // time-to-first-token
  if (signal?.aborted) return;

  const tokens = target.match(/\s+|\S+/g) || [target];
  let emitted = "";
  let buf = "";
  let sinceFlush = 0;
  for (const tok of tokens) {
    if (signal?.aborted) return;
    buf += tok;
    sinceFlush += 1;
    // flush every few tokens, faster than realtime so a long doc doesn't drag
    if (sinceFlush >= 3) {
      emitted += buf;
      onChunk(buf);
      buf = "";
      sinceFlush = 0;
      await delay(28);
    }
  }
  if (buf) {
    emitted += buf;
    onChunk(buf);
  }
  await delay(150);
  onDone(emitted);
}
