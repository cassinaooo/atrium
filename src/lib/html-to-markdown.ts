import TurndownService from "turndown";

// HTML -> Markdown conversion for pasted / shared rich content.
//
// turndown (v7) bundles a pure-JS DOM (domino), so this runs identically in
// the browser (paste handler) and in Node (tests / server) WITHOUT pulling in
// jsdom — keeping it well clear of the `link` route's jsdom prohibition
// (see AGENTS.md "Server-side module boundaries").
const service = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
});

export function htmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return "";
  return service.turndown(html).trim();
}
