// Pure dispatch logic for the Web Share Target: decide whether shared
// content should behave like adding a URL to the Reading List or like
// drafting a new snippet.
//
// Rule (from the product spec):
//   - If the stripped shared content is JUST a URL (one URL, nothing
//     else) -> Reading List (existing add-link flow).
//   - Otherwise (free text, or text with a URL mixed in) -> snippet
//     draft, capturing a separately-provided source URL if present.

export interface ShareInput {
  title?: string | null;
  text?: string | null;
  url?: string | null;
}

export type ShareClassification =
  | { kind: "empty" }
  | { kind: "url"; url: string }
  | { kind: "snippet"; snippet: { text: string; sourceUrl: string | null } };

// Returns the trimmed string if it is exactly one http(s) URL with no
// other non-whitespace content; otherwise null.
function asBareHttpUrl(s: string): string | null {
  const t = s.trim();
  if (!t || /\s/.test(t)) return null; // any internal whitespace => more than one token
  try {
    const u = new URL(t);
    if (u.protocol === "http:" || u.protocol === "https:") return t;
  } catch {
    /* not a URL */
  }
  return null;
}

function validHttpUrlOrNull(s: string | null | undefined): string | null {
  if (!s) return null;
  return asBareHttpUrl(s);
}

export function classifyShare(input: ShareInput): ShareClassification {
  const text = (input.text ?? "").trim();
  const urlParam = (input.url ?? "").trim();

  // The primary content the user shared is the selected text when present,
  // falling back to the url param (Chrome puts a shared tab's URL in `text`,
  // others use `url`).
  const content = text || urlParam;
  if (!content) return { kind: "empty" };

  // Just a URL (one token, http/https) -> Reading List.
  const bare = asBareHttpUrl(content);
  if (bare) return { kind: "url", url: bare };

  // Otherwise it's a snippet. A separately-provided url param becomes the
  // source link (only if it's a valid http(s) URL and isn't the content
  // itself).
  const sourceUrl =
    urlParam && urlParam !== content ? validHttpUrlOrNull(urlParam) : null;

  return { kind: "snippet", snippet: { text: content, sourceUrl } };
}
