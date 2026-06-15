import { marked } from "marked";

// Render markdown -> HTML. marked is already a project dependency and is used
// server-side in the real app; here we render client-side for the prototype.
marked.setOptions({ gfm: true, breaks: false });

export function renderMarkdown(md: string): string {
  return marked.parse(md, { async: false }) as string;
}

const WPS = 2.6; // words/sec ~= 156 wpm, a calm reading-aloud pace
export const estimateDuration = (words: number) => Math.max(2, words / WPS);
const countWords = (s: string) => (s.trim().match(/\S+/g) || []).length;

// Sentence boundary splitter that keeps the terminator with the sentence.
function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?]+[.!?]+[)\]"']*\s*|[^.!?]+$/g);
  return parts ? parts.map((p) => p).filter((p) => p.trim().length) : text.trim() ? [text] : [];
}

export interface WrappedParagraph {
  el: HTMLElement;
  sentences: HTMLElement[];
  wordCount: number;
  durationSec: number;
}

// Walks a rendered container and wraps each sentence (across inline <a>/<strong>/
// <code> etc.) in <span class="s" data-p data-s>, returning per-paragraph metadata
// so the simulated player and the highlight stay in lock-step. Code blocks and
// images are intentionally left unwrapped (never spoken, never highlighted).
// Browser-only (uses the live DOM) — mirrors the real app's wrap-sentences.ts.
export function wrapSentences(container: HTMLElement): WrappedParagraph[] {
  const blocks = Array.from(
    container.querySelectorAll<HTMLElement>("p, h1, h2, h3, h4, li, blockquote > p"),
  ).filter((b) => !b.closest("pre") && b.textContent && b.textContent.trim().length > 0);

  const paragraphs: WrappedParagraph[] = [];

  blocks.forEach((block, pIndex) => {
    const sentences: HTMLElement[] = [];
    let sIndex = 0;
    let current = makeSpan(pIndex, sIndex);

    const flush = () => {
      if (current.childNodes.length) {
        sentences.push(current);
        sIndex += 1;
        current = makeSpan(pIndex, sIndex);
      }
    };

    const walk = (node: ChildNode) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent || "";
        const pieces = splitSentences(text);
        pieces.forEach((piece) => {
          current.appendChild(document.createTextNode(piece));
          if (/[.!?][)\]"']*\s*$/.test(piece)) flush();
        });
      } else {
        // keep inline elements (links, bold, code) intact inside the current sentence
        current.appendChild(node.cloneNode(true));
      }
    };

    Array.from(block.childNodes).forEach(walk);
    flush();

    block.replaceChildren(...sentences);
    const wordCount = countWords(block.textContent || "");
    paragraphs.push({
      el: block,
      sentences,
      wordCount,
      durationSec: estimateDuration(wordCount),
    });
  });

  return paragraphs;
}

function makeSpan(p: number, s: number): HTMLElement {
  const span = document.createElement("span");
  span.className = "s";
  span.dataset.p = String(p);
  span.dataset.s = String(s);
  return span;
}

// Sentence-length weights within a paragraph, used to estimate which sentence is
// "being spoken" from elapsed time (the real TTS returns no word timestamps).
export function sentenceWeights(p: WrappedParagraph): number[] {
  const counts = p.sentences.map((s) => Math.max(1, countWords(s.textContent || "")));
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  return counts.map((c) => c / total);
}
