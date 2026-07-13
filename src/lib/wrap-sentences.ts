// Apply a server-computed sentence partition to a rendered paragraph: wrap each
// sentence's words in <span data-sentence="k"> so the active sentence can be
// highlighted (and siblings dimmed) without re-rendering the server HTML.
//
// The PARTITION is decided ONCE, server-side, by `planReading` (plan-reading.ts)
// and handed in as per-sentence WORD COUNTS — so the spans and the forced-alignment
// offsets come from the same source and can't drift, and this module never
// re-segments. Word counts are substrate-independent: we walk the rendered DOM's
// words in document order and cut at the cumulative counts, so block boundaries fall
// out for free without mapping char offsets between the spoken text and the DOM.
//
// Browser-only: uses the DOM globals (DOMParser/TreeWalker), NOT the jsdom package,
// so it stays clear of the no-jsdom-in-src rule and runs in the client (and
// jsdom-env unit tests).

import { SENTENCE_MARK, PARAGRAPH_MARK } from "./editor-markers";

const SENTENCE_CLASS = "ssh-sentence";
const WRAPPED_ATTR = "data-ssh-wrapped";

// Block-level tags that close a word (mirrors markdownToSpeakableText, which emits a
// `\n` at each of these — so the flattened spoken text never joins a word across one).
// A word only continues across INLINE boundaries (a/strong/em/sup/…), never these.
const BLOCK_TAGS = new Set([
  "P", "LI", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6",
  "DD", "DT", "FIGCAPTION", "TD", "TH", "TR", "DIV", "PRE",
]);

// The nearest block-level ancestor of a node within `root` (root itself as fallback).
function blockOf(node: Node, root: HTMLElement): Element {
  let el = node.parentElement;
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName)) return el;
    el = el.parentElement;
  }
  return root;
}

// String form: parse rendered paragraph HTML, wrap its sentences per `wordCounts`,
// and return the wrapped HTML. SnippetView renders this directly (so the spans live
// in React's managed tree and survive re-renders). Browser/jsdom only (DOMParser).
// With `opts.markers`, also bake in the bronze break markers (▪ between sentences,
// ¶ at the end of each block) — the same presentation cue the editor shows.
export function wrapSentencesHtml(
  html: string,
  wordCounts: number[],
  opts?: { markers?: boolean }
): { html: string } {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return { html };
  wrapSentencesByCounts(root, wordCounts);
  if (opts?.markers) insertBreakMarkers(root);
  return { html: root.innerHTML };
}

// A purely-decorative bronze break marker (▪ or ¶). aria-hidden + unselectable so it
// stays out of the accessibility tree and out of copied text.
function makeMarker(glyph: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = "reader-mark";
  span.setAttribute("aria-hidden", "true");
  span.textContent = glyph;
  return span;
}

// Insert ▪ before each INTERIOR sentence (not a block's first) and ¶ after each
// block's last sentence — mirroring the editor's markers, grouped per block so a
// new paragraph/list-item never gets a leading ▪. A ▪ marks a SENTENCE boundary
// (the data-sentence index changes), not a span boundary: one sentence yields
// multiple spans when inline markup (<strong>/<a>/…) splits it across text nodes,
// and those must not get squares — the partition IS the TTS segmentation.
function insertBreakMarkers(root: HTMLElement): void {
  const spans = Array.from(root.querySelectorAll(`span.${SENTENCE_CLASS}`)) as HTMLElement[];
  if (!spans.length) return;
  const sentenceIdx = (el: HTMLElement) => el.getAttribute("data-sentence");
  let blockStart = 0;
  const flushBlock = (start: number, end: number) => {
    for (let i = start + 1; i < end; i++) {
      if (sentenceIdx(spans[i]) === sentenceIdx(spans[i - 1])) continue;
      spans[i].parentNode?.insertBefore(makeMarker(SENTENCE_MARK), spans[i]);
    }
    const last = spans[end - 1];
    last.parentNode?.insertBefore(makeMarker(PARAGRAPH_MARK), last.nextSibling);
  };
  for (let i = 1; i <= spans.length; i++) {
    if (i === spans.length || blockOf(spans[i], root) !== blockOf(spans[blockStart], root)) {
      flushBlock(blockStart, i);
      blockStart = i;
    }
  }
}

export function wrapSentencesByCounts(root: HTMLElement, wordCounts: number[]): void {
  // Idempotent: a React re-render may re-run this on already-wrapped HTML.
  if (root.hasAttribute(WRAPPED_ATTR)) return;
  if (!wordCounts.length) {
    root.setAttribute(WRAPPED_ATTR, "1");
    return;
  }

  // Cumulative word-index bounds → the sentence a given global word belongs to.
  const bounds: number[] = [];
  let acc = 0;
  for (const c of wordCounts) {
    acc += c;
    bounds.push(acc);
  }
  const total = acc;
  const sentenceOf = (wi: number): number => {
    const w = Math.min(wi, total - 1);
    for (let k = 0; k < bounds.length; k++) if (w < bounds[k]) return k;
    return bounds.length - 1;
  };

  // Snapshot text nodes before mutating (we replace them as we go).
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) textNodes.push(node as Text);

  let wi = 0; // global word cursor across the whole segment, in document order
  // A word can SPAN adjacent text nodes when there's no whitespace between them —
  // e.g. an inline link's `</a>` immediately followed by a comma puts "Council" and
  // "," in separate text nodes, but it's ONE word. `planReading` counts words on the
  // flattened spoken text (where it's one), so we must too, or the counts drift and
  // every later sentence's span shifts by one. `wordOpen` tracks whether the last
  // char emitted was non-whitespace (so the next node's leading word continues it).
  let wordOpen = false;
  let lastIndex = 0;
  let prevBlock: Element | null = null;
  for (const textNode of textNodes) {
    // A block boundary closes any open word (the spoken text has a `\n` there), so a
    // word only continues across inline elements within the SAME block.
    const block = blockOf(textNode, root);
    if (block !== prevBlock) wordOpen = false;
    prevBlock = block;

    const value = textNode.nodeValue ?? "";
    const tokens = value.match(/\S+|\s+/g);
    if (!tokens) continue;

    const frag = document.createDocumentFragment();
    // Accumulate a maximal run of same-sentence content (incl. its internal
    // whitespace) within this text node, then emit it as ONE span with the OUTER
    // whitespace peeled — so the highlight tint stops at the last glyph and the
    // inter-sentence gap stays a bare text node (no char is ever dropped).
    let runIndex: number | null = null;
    let runText = "";
    const flush = () => {
      if (runIndex == null) return;
      const lead = /^\s+/.exec(runText)?.[0] ?? "";
      const afterLead = runText.slice(lead.length);
      const trail = /\s+$/.exec(afterLead)?.[0] ?? "";
      const core = afterLead.slice(0, afterLead.length - trail.length);
      if (lead) frag.appendChild(document.createTextNode(lead));
      if (core) {
        const span = document.createElement("span");
        span.setAttribute("data-sentence", String(runIndex));
        span.className = SENTENCE_CLASS;
        span.textContent = core;
        frag.appendChild(span);
      }
      if (trail) frag.appendChild(document.createTextNode(trail));
      runIndex = null;
      runText = "";
    };

    let first = true;
    for (const tok of tokens) {
      if (!/\S/.test(tok)) {
        // Whitespace: closes any open word, then internal to the run / a bare gap.
        wordOpen = false;
        if (runIndex == null) frag.appendChild(document.createTextNode(tok));
        else runText += tok;
        first = false;
        continue;
      }
      let k: number;
      if (first && wordOpen) {
        // Continuation of the previous node's still-open word (no whitespace
        // between) — same word, same sentence; don't advance the word cursor.
        k = lastIndex;
      } else {
        k = total > 0 ? sentenceOf(wi) : 0;
        wi++;
        lastIndex = k;
      }
      wordOpen = true;
      first = false;
      if (runIndex == null) {
        runIndex = k;
        runText = tok;
      } else if (k === runIndex) {
        runText += tok;
      } else {
        flush();
        runIndex = k;
        runText = tok;
      }
    }
    flush();
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  root.setAttribute(WRAPPED_ATTR, "1");
}
