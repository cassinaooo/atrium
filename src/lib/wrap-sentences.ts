// Apply a server-computed sentence partition to a rendered paragraph: wrap each
// sentence's words in <span data-sentence="k"> so the active sentence can be
// highlighted (and siblings dimmed) without re-rendering the server HTML.
//
// The PARTITION is decided ONCE, server-side, by `planSegment` (sentence-
// segmentation.ts) and handed in as per-sentence WORD COUNTS — so the spans and
// the forced-alignment offsets come from the same source and can't drift, and this
// module never re-segments. Word counts are substrate-independent: we walk the
// rendered DOM's words in document order and cut at the cumulative counts, so block
// boundaries and tiny-block folds (already baked into the counts) fall out for free
// without mapping char offsets between the spoken text and the DOM.
//
// Browser-only: uses the DOM globals (DOMParser/TreeWalker), NOT the jsdom package,
// so it stays clear of the no-jsdom-in-src rule and runs in the client (and
// jsdom-env unit tests).

const SENTENCE_CLASS = "ssh-sentence";
const WRAPPED_ATTR = "data-ssh-wrapped";

// String form: parse rendered paragraph HTML, wrap its sentences per `wordCounts`,
// and return the wrapped HTML. SnippetView renders this directly (so the spans live
// in React's managed tree and survive re-renders). Browser/jsdom only (DOMParser).
export function wrapSentencesHtml(html: string, wordCounts: number[]): { html: string } {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return { html };
  wrapSentencesByCounts(root, wordCounts);
  return { html: root.innerHTML };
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
  for (const textNode of textNodes) {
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

    for (const tok of tokens) {
      if (!/\S/.test(tok)) {
        // Whitespace: internal to the current run, or (if no run yet) a bare gap.
        if (runIndex == null) frag.appendChild(document.createTextNode(tok));
        else runText += tok;
        continue;
      }
      const k = total > 0 ? sentenceOf(wi) : 0;
      wi++;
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
