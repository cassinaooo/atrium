import {
  resolveProjectAndToken,
  vertexModelEndpoint,
  resetVertexAuthCache,
} from "./vertex-auth";
import { buildRefinePrompt, REFINE_PROMPT_VERSION } from "./refine-prompt";

// "Refine with LLM" — server-only (pulls google-auth-library via vertex-auth).
// Sends the snippet's CANONICAL markdown to Gemini with the versioned
// refinement prompt and returns a TTS-friendly refined version. The caller
// (refine route) returns it as a PREVIEW; nothing is persisted until the user
// accepts (PATCH refined_markdown).
//
// Structured output is FORCED via responseSchema so the model returns exactly
// {"refined_markdown": "..."} — it can't wrap the document in chat prose or
// commentary, which is the main mechanical guard against prose drift. The
// prompt's hard constraint (verbatim prose) covers the semantic side.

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
        // (gemini-2.5-flash caps at 65k output tokens).
        maxOutputTokens: 65535,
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
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Vertex refine returned no candidates");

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
  return { refinedMarkdown: refined, promptVersion: REFINE_PROMPT_VERSION };
}
