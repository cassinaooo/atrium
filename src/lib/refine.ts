import {
  resolveProjectAndToken,
  vertexModelEndpoint,
  resetVertexAuthCache,
} from "./vertex-auth";
import { buildRefinePrompt, cleanupRefined, REFINE_PROMPT_VERSION } from "./refine-prompt";

// "Refine with LLM" — server-only (pulls google-auth-library via vertex-auth).
// Sends the snippet's CANONICAL markdown to Gemini with the versioned
// refinement prompt and returns a TTS-friendly refined version. Neither variant
// persists directly; the streaming variant exposes an onComplete hook the route
// uses to durably save the finished refinement (see the route).
//
// Two variants:
//  - streamRefineMarkdown — what the refine ROUTE serves (progressive text
//    for the Refine tab's live render + section playback).
//  - refineMarkdown (buffered) — structured-output variant kept for
//    non-streaming callers (batch warmers, scripted iteration). Output is
//    FORCED via responseSchema so the model returns exactly
//    {"refined_markdown": "..."} — it can't wrap the document in chat prose.
//    The streaming variant relies on the prompt's "text" format instruction +
//    cleanupRefined instead.

const REFINE_MODEL = "gemini-2.5-flash";

// Test-only alias (same memoized auth as TTS).
export function resetRefineAuthCache(): void {
  resetVertexAuthCache();
}

export interface RefineMarks {
  tokenMs?: number;
  modelMs?: number;
}

export interface RefineOptions {
  instructions?: string | null;
  marks?: RefineMarks;
}

export interface RefineResult {
  refinedMarkdown: string;
  promptVersion: string;
}

export async function refineMarkdown(
  markdown: string,
  { instructions, marks }: RefineOptions = {}
): Promise<RefineResult> {
  const tStart = performance.now();
  const { project, token } = await resolveProjectAndToken();
  const tToken = performance.now();

  const res = await fetch(vertexModelEndpoint(project, REFINE_MODEL, "generateContent"), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: buildRefinePrompt(markdown, instructions) }] }],
      generationConfig: {
        // Low temperature: this is a mechanical transform, not creative work.
        temperature: 0.1,
        // Long documents in => comparable length out; give the model headroom
        // (gemini-2.5-flash caps at 65k output tokens). Thinking is DISABLED:
        // 2.5-flash thinks by default and the thoughts count against
        // maxOutputTokens — with an ~87 KB document that alone blew the budget
        // (finishReason MAX_TOKENS before the document was re-emitted).
        maxOutputTokens: 65535,
        thinkingConfig: { thinkingBudget: 0 },
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: { refined_markdown: { type: "STRING" } },
          required: ["refined_markdown"],
        },
      },
    }),
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Vertex refine failed: ${res.status} ${res.statusText} ${detail}`.trim());
  }

  const json = (await res.json()) as {
    candidates?: {
      content?: { parts?: { text?: string; thought?: boolean }[] };
      finishReason?: string;
    }[];
  };
  const candidate = json.candidates?.[0];
  // Long outputs come back split across MULTIPLE parts — they must be
  // concatenated, or the JSON is truncated mid-string (real failure seen with
  // an ~87 KB document). Thought parts (thinking models) are excluded.
  const text = (candidate?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === "string")
    .map((p) => p.text)
    .join("");
  if (!text) throw new Error("Vertex refine returned no candidates");
  if (candidate?.finishReason && candidate.finishReason !== "STOP") {
    throw new Error(`Vertex refine stopped early: ${candidate.finishReason}`);
  }

  // responseSchema makes this valid JSON by contract; a parse failure means the
  // model violated it (e.g. output-token truncation) — surface it as an error.
  const parsed = JSON.parse(text) as { refined_markdown?: string };
  const refined = parsed.refined_markdown;
  if (!refined || !refined.trim()) {
    throw new Error("Vertex refine returned empty refined_markdown");
  }

  if (marks) {
    marks.tokenMs = tToken - tStart;
    marks.modelMs = performance.now() - tToken;
  }
  return { refinedMarkdown: cleanupRefined(refined), promptVersion: REFINE_PROMPT_VERSION };
}

// --- Streaming variant ----------------------------------------------------

export interface StreamRefineOptions {
  instructions?: string | null;
  // Called with the COMPLETE raw text after the final chunk, before the stream
  // closes — within the function lifecycle. The route uses it both to log AND
  // to DURABLY PERSIST the finished refinement server-side (so a completed
  // refinement isn't lost when the client's follow-up PATCH dies on a flaky
  // mobile connection). Awaited, so the save finishes before the stream closes.
  onComplete?: (fullText: string) => void | Promise<void>;
}

// Streams the refined markdown as Gemini generates it (streamGenerateContent
// SSE -> plain UTF-8 text chunks), so the Refine tab can render — and play —
// sections progressively instead of waiting ~1 min for a long document.
//
// Streaming can't use responseSchema (a progressively-arriving JSON-escaped
// string isn't renderable), so this variant uses the prompt's "text" output
// format. The cleanupRefined() post-pass runs CLIENT-side on the finished
// text before it's persisted (it's pure + isomorphic).
//
// Auth/token resolve BEFORE the stream is returned, so a credential failure
// rejects here (route -> 500). A mid-stream model failure errors the stream;
// the client keeps the partial text visible and offers retry.
export async function streamRefineMarkdown(
  markdown: string,
  { instructions, onComplete }: StreamRefineOptions = {}
): Promise<ReadableStream<Uint8Array>> {
  const { project, token } = await resolveProjectAndToken();
  const encoder = new TextEncoder();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        const res = await fetch(
          vertexModelEndpoint(project, REFINE_MODEL, "streamGenerateContent?alt=sse"),
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                { role: "user", parts: [{ text: buildRefinePrompt(markdown, instructions, "text") }] },
              ],
              generationConfig: {
                temperature: 0.1,
                maxOutputTokens: 65535,
                // Same MAX_TOKENS trap as the buffered call: thinking eats the
                // output budget on long documents. Keep it off.
                thinkingConfig: { thinkingBudget: 0 },
              },
            }),
          }
        );
        if (!res.ok || !res.body) {
          const detail = res.ok ? "" : await res.text().catch(() => "");
          throw new Error(`Vertex refine stream failed: ${res.status} ${res.statusText} ${detail}`.trim());
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let sse = "";
        let full = "";
        let finishReason: string | undefined;

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          sse += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = sse.indexOf("\n")) >= 0) {
            const line = sse.slice(0, nl);
            sse = sse.slice(nl + 1);
            if (!line.startsWith("data:")) continue;
            let evt: {
              candidates?: {
                content?: { parts?: { text?: string; thought?: boolean }[] };
                finishReason?: string;
              }[];
            };
            try {
              evt = JSON.parse(line.slice(5).trim());
            } catch {
              continue;
            }
            const candidate = evt.candidates?.[0];
            if (candidate?.finishReason) finishReason = candidate.finishReason;
            for (const part of candidate?.content?.parts ?? []) {
              if (part.thought || typeof part.text !== "string" || !part.text) continue;
              full += part.text;
              controller.enqueue(encoder.encode(part.text));
            }
          }
        }

        if (finishReason && finishReason !== "STOP") {
          throw new Error(`Vertex refine stopped early: ${finishReason}`);
        }
        if (!full.trim()) {
          throw new Error("Vertex refine stream produced no text");
        }
        try {
          await onComplete?.(full);
        } catch {
          /* logging / persistence must never error the stream — the client
             still has the full text and falls back to its own PATCH. */
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}
