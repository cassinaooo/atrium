// The completed-paragraph prefix of a streaming "Refine with LLM" run.
//
// "Refine with LLM" now streams its refined markdown straight into the STANDARD
// reading view (one code path): the client derives reading segments from the
// streamed text and plays them through the same player/highlight/scrubber a saved
// passage uses (audio via the content-addressed preview route, since the refined
// text isn't persisted until the run completes — see SnippetView + plan-reading).
//
// While the model is still streaming, the FINAL block is mid-generation: it has no
// trailing paragraph break yet, so its sentence partition / spoken text / audio
// would churn chunk-to-chunk. We exclude it and surface only paragraphs that have
// closed (a `\n\n` after them). Once the stream is done (`streaming === false`)
// every block is complete and included. Completed paragraphs are append-stable
// (blank-line split, no forward coalesce in plan-reading), so the reader's segment
// list only ever grows and already-shown paragraphs stay byte-identical.
export function completedRefinedMarkdown(streamText: string, streaming: boolean): string {
  const norm = (streamText ?? "").replace(/\r\n/g, "\n");
  if (!streaming) return norm.trim();
  // Everything up to the last paragraph break has closed; the tail after it is the
  // in-progress block. Normalize first so \r\n doesn't hide the boundary. No break
  // yet ⇒ nothing has completed.
  const i = norm.lastIndexOf("\n\n");
  return i >= 0 ? norm.slice(0, i).trim() : "";
}
