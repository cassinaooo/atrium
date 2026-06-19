import { chunkRanges, spokenWeight, estimateSeconds } from "./sentence-split";

// Wrap each sentence of a rendered paragraph in a <span data-sentence="k"> so the
// active sentence can be highlighted (and dimmed siblings) without re-rendering
// the server HTML. Browser-only: uses the DOM globals (document/TreeWalker), NOT
// the jsdom package — so it stays clear of the no-jsdom-in-src rule and runs only
// in the client (and jsdom-env unit tests). Returns per-sentence weights aligned
// 1:1 with the spans (and with sentence-split's activeSentence).

const SENTENCE_CLASS = "ssh-sentence";
const WRAPPED_ATTR = "data-ssh-wrapped";

// A leaf block this short (estimated spoken seconds) is too brief to be its own
// seekable/highlightable sentence — a footnote ref ("[5]" ≈ 0.5s), a stray marker,
// a one-word line. Instead of minting a phantom seek stop (the off-by-one), it folds
// into the PREVIOUS sentence. Purely size-based (no footnote pattern-matching); well
// below the ~10s sentence floor so genuine short list items / headings keep their
// own index. Only bites in MULTI-block segments — a standalone short paragraph/
// heading is the first (only) block, so there's nothing to fold it into.
const TINY_BLOCK_SECONDS = 3;

// Block-level leaves whose inline text we segment. Sentences never cross one of
// these (so a list item / heading is its own sentence stream).
const BLOCK_SELECTOR = "p,li,blockquote,h1,h2,h3,h4,h5,h6,dd,dt,figcaption,td,th";

// String form: parse rendered paragraph HTML, wrap its sentences, and return the
// wrapped HTML + weights. SnippetView renders this wrapped HTML directly (so the
// spans live in React's managed tree and survive re-renders) and feeds the
// weights to useSpokenScroll. Browser/jsdom only (DOMParser).
export function wrapSentencesHtml(html: string): { html: string; weights: number[] } {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return { html, weights: [] };
  const weights = wrapSentencesInElement(root);
  return { html: root.innerHTML, weights };
}

export function wrapSentencesInElement(root: HTMLElement): number[] {
  // Idempotent: re-derive weights from existing spans instead of double-wrapping.
  if (root.hasAttribute(WRAPPED_ATTR)) {
    return readWeights(root);
  }

  const blocks = collectBlocks(root);
  const weights: number[] = [];
  let globalIndex = 0;
  let lastIndex = -1; // last assigned sentence index, for folding a tiny block into

  for (const block of blocks) {
    const full = block.textContent ?? "";
    if (!full.trim()) continue;

    let indexed: { start: number; end: number; text: string; gi: number }[];
    if (estimateSeconds(full) < TINY_BLOCK_SECONDS && lastIndex >= 0) {
      // Too short to be its own sentence (see TINY_BLOCK_SECONDS) and there's a
      // previous sentence to fold into: the WHOLE block joins that sentence's index
      // (its spans highlight with it; its weight adds to it). No phantom seek stop,
      // no off-by-one — and generic, so any tiny block (footnote, stray glyph) is
      // handled the same way without pattern-matching.
      indexed = [{ start: 0, end: full.length, text: full, gi: lastIndex }];
      weights[lastIndex] += spokenWeight(full);
    } else {
      const ranges = chunkRanges(full); // merge sub-floor sentences (see chunkRanges)
      if (ranges.length === 0) continue;
      // Snapshot global index + weight for each range before mutating the DOM.
      indexed = ranges.map((r) => {
        const gi = globalIndex++;
        weights.push(spokenWeight(r.text));
        lastIndex = gi;
        return { ...r, gi };
      });
    }

    // Collect text nodes with their absolute offset within the block's text.
    const nodes: { node: Text; start: number; end: number }[] = [];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const text = n as Text;
      const len = text.nodeValue?.length ?? 0;
      nodes.push({ node: text, start: offset, end: offset + len });
      offset += len;
    }

    // Replace each text node with sentence-sliced spans. Offsets were computed
    // before any mutation and each node is replaced independently, so they stay
    // valid throughout.
    for (const { node, start, end } of nodes) {
      const overlaps = indexed.filter((r) => r.start < end && r.end > start);
      if (overlaps.length === 0) continue;
      const value = node.nodeValue ?? "";
      const frag = document.createDocumentFragment();
      for (const r of overlaps) {
        const absStart = Math.max(r.start, start);
        const absEnd = Math.min(r.end, end);
        const piece = value.slice(absStart - start, absEnd - start);
        if (!piece) continue;

        // Keep the sentence's OUTER whitespace out of the highlighted span so the
        // amber tint ends at the last visible glyph and never bleeds across the
        // inter-sentence gap. Peel leading space only on the piece that holds the
        // range start, trailing space only on the piece that holds the range end;
        // emit the peeled whitespace as a bare text node so no character is lost.
        let lead = "";
        let core = piece;
        if (absStart === r.start) {
          const m = /^\s+/.exec(core);
          if (m) {
            lead = m[0];
            core = core.slice(lead.length);
          }
        }
        let trail = "";
        if (absEnd === r.end) {
          const m = /\s+$/.exec(core);
          if (m) {
            trail = m[0];
            core = core.slice(0, core.length - trail.length);
          }
        }

        if (lead) frag.appendChild(document.createTextNode(lead));
        if (core) {
          const span = document.createElement("span");
          span.setAttribute("data-sentence", String(r.gi));
          span.className = SENTENCE_CLASS;
          span.textContent = core;
          frag.appendChild(span);
        }
        if (trail) frag.appendChild(document.createTextNode(trail));
      }
      node.parentNode?.replaceChild(frag, node);
    }
  }

  root.setAttribute(WRAPPED_ATTR, "1");
  return weights;
}

function collectBlocks(root: HTMLElement): HTMLElement[] {
  const found = Array.from(root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)).filter(
    // Leaf blocks only — skip a block that itself contains another block (e.g. a
    // blockquote wrapping <p>); the inner one is segmented instead.
    (el) => !el.querySelector(BLOCK_SELECTOR)
  );
  return found.length ? found : [root];
}

function readWeights(root: HTMLElement): number[] {
  // Accumulate each sentence's full TEXT (a sentence may span multiple spans), then
  // weight by SPOKEN length so the re-derived weights match the freshly-wrapped ones.
  const byIndex = new Map<number, string>();
  for (const span of root.querySelectorAll<HTMLElement>("[data-sentence]")) {
    const gi = Number(span.getAttribute("data-sentence"));
    byIndex.set(gi, (byIndex.get(gi) ?? "") + (span.textContent ?? ""));
  }
  return [...byIndex.keys()]
    .sort((a, b) => a - b)
    .map((gi) => spokenWeight(byIndex.get(gi) ?? ""));
}
