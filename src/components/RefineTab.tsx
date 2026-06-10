"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlayer } from "@/context/PlayerProvider";
import { segmentMarkdown } from "@/lib/markdown-segments";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { cleanupRefined } from "@/lib/refine-prompt";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";

// The Refine tab on the snippet view: streams the LLM refinement as it's
// generated, renders it block by block, and lets each COMPLETED block be
// played immediately (preview TTS) — before anything is accepted.
//
// Playing a preview block synthesizes into the SAME content-addressed cache
// the accepted snippet's paragraph queue will use (identical spoken text =>
// identical key), so preview listening pre-warms post-accept playback.
//
// Accept persists refined_markdown via PATCH (body_markdown untouched);
// Discard drops the preview without a trace; Revert clears a stored
// refinement. The Read tab always reflects the persisted state (server
// rendered; router.refresh() after accept/revert).

type Phase = "idle" | "streaming" | "done" | "busy";

export default function RefineTab({
  snippetId,
  title,
  refinedActive,
}: {
  snippetId: string;
  title: string;
  // Whether the PERSISTED snippet currently has a refinement.
  refinedActive: boolean;
}) {
  const router = useRouter();
  const { state, playQueue } = usePlayer();

  const [phase, setPhase] = useState<Phase>("idle");
  const [instructions, setInstructions] = useState("");
  const [text, setText] = useState(""); // streamed refined markdown
  const [error, setError] = useState<string | null>(null);
  // Which preview section is loading audio (POST in flight) — playback
  // highlight itself is derived from the PLAYER state below, exactly like the
  // reading screen, so it persists while the section actually plays.
  const [loadingSeg, setLoadingSeg] = useState<number | null>(null);
  const promptVersionRef = useRef<string>("unknown");
  const abortRef = useRef<AbortController | null>(null);

  // Re-segment on every streamed chunk so blocks appear as they complete.
  // While streaming, the LAST segment is usually mid-generation — only the
  // ones before it are complete (playable).
  const segments = useMemo(() => (text ? segmentMarkdown(text) : []), [text]);
  const completeCount = phase === "streaming" ? Math.max(0, segments.length - 1) : segments.length;

  // Same highlight mechanism as the reading screen: the playing track carries
  // groupId + segmentIndex, and the active section is derived from the global
  // player state — so it stays highlighted for the whole playback.
  const previewGroup = `refine-preview:${snippetId}`;
  const currentTrack = state.tracks[state.currentIndex];
  const activeSeg =
    currentTrack?.groupId === previewGroup ? currentTrack.segmentIndex ?? null : null;

  async function run(baseText?: string) {
    setError(null);
    setText("");
    setPhase("streaming");
    const abort = new AbortController();
    abortRef.current = abort;
    // Accumulated OUTSIDE the try so the catch sees the real progress — the
    // `text` state var would be the stale "" captured at run() start.
    let acc = "";
    try {
      const res = await apiFetch(`/api/snippets/${snippetId}/refine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instructions: instructions.trim() || undefined,
          // "Refine further": iterate on the previous output instead of the
          // canonical body, so follow-up instructions build on what the user
          // just reviewed.
          base_text: baseText,
        }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) throw new Error("refine failed");
      promptVersionRef.current = res.headers.get("x-refine-prompt-version") ?? "unknown";

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setText(acc);
      }
      if (!acc.trim()) throw new Error("empty refinement");
      setText(cleanupRefined(acc));
      setPhase("done");
    } catch {
      if (abort.signal.aborted) {
        // User cancelled: back to the start, no error banner.
        setText("");
        setPhase("idle");
        return;
      }
      // Keep any partial text visible so the user sees how far it got.
      setError("Refinement failed. Try again.");
      setPhase(acc.trim() ? "done" : "idle");
    } finally {
      abortRef.current = null;
    }
  }

  function cancel() {
    abortRef.current?.abort();
  }

  // Play one refined block NOW (before accepting): synthesize it into the
  // content-addressed cache, then enqueue the immutable GET url.
  async function playSegment(i: number) {
    const seg = segments[i];
    if (!seg?.spoken.trim()) return;
    setLoadingSeg(i);
    setError(null);
    try {
      const res = await apiFetch("/api/tts/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: seg.spoken }),
      });
      if (!res.ok) throw new Error("preview failed");
      const { v } = await res.json();
      playQueue(
        [
          {
            id: `${snippetId}#preview-${i}`,
            title,
            url: `/api/tts/preview?v=${v}`,
            groupId: previewGroup,
            segmentIndex: i,
          },
        ],
        0
      );
    } catch {
      setError("Couldn't play that section. Try again.");
    } finally {
      setLoadingSeg(null);
    }
  }

  async function accept() {
    setPhase("busy");
    setError(null);
    try {
      const res = await apiFetch(`/api/snippets/${snippetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          refined_markdown: cleanupRefined(text),
          refine_prompt_version: promptVersionRef.current,
        }),
      });
      if (!res.ok) throw new Error("accept failed");
      trackEvent("snippet.refined", {
        promptVersion: promptVersionRef.current,
        customInstructions: !!instructions.trim(),
      });
      setText("");
      setPhase("idle");
      router.refresh(); // Read tab re-renders from the refined version
    } catch {
      setError("Couldn't save the refinement. Try again.");
      setPhase("done");
    }
  }

  async function revert() {
    setPhase("busy");
    setError(null);
    try {
      const res = await apiFetch(`/api/snippets/${snippetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refined_markdown: null }),
      });
      if (!res.ok) throw new Error("revert failed");
      setPhase("idle");
      router.refresh();
    } catch {
      setError("Couldn't revert. Try again.");
      setPhase("idle");
    }
  }

  function discard() {
    setText("");
    setError(null);
    setPhase("idle");
  }

  const proseClass =
    "prose prose-sm max-w-none text-gray-800 [&_blockquote]:border-l-4 [&_blockquote]:border-gray-200 [&_blockquote]:pl-3 [&_blockquote]:text-gray-500 [&_li]:ml-5 [&_li]:list-disc [&_p]:my-2";

  return (
    <div className="mt-4">
      {/* Status banner for an already-persisted refinement. */}
      {refinedActive && phase === "idle" && !text && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50 p-3">
          <p className="text-xs text-gray-700">
            ✓ A refined version is active — the Read tab and playback use it.
            Your original text is untouched.
          </p>
          <button
            type="button"
            onClick={revert}
            data-testid="refine-revert"
            className="shrink-0 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Revert to original
          </button>
        </div>
      )}

      {/* Run controls. */}
      {(phase === "idle" || phase === "busy") && !text && (
        <div className="rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-xs text-gray-500">
            Prepare this snippet for listening: header cues, code-block
            summaries, repaired formatting, page chrome removed. Your words are
            never changed, and you review the result before it&apos;s saved.
          </p>
          <label className="mt-3 block text-xs font-medium text-gray-700">
            Extra instructions for this snippet (optional)
          </label>
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="e.g. Skip the footnotes section entirely."
            data-testid="refine-instructions"
            className="mt-1 h-16 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={() => run()}
              disabled={phase === "busy"}
              data-testid="refine-run"
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 hover:bg-violet-700"
            >
              {refinedActive ? "↻ Refine again" : "✨ Refine with LLM"}
            </button>
          </div>
        </div>
      )}

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {/* Immediately after tapping Refine, before the first chunk lands: the
          model is reading the whole document, so there's a real multi-second
          gap with no text — show that something is happening (previously the
          button just vanished into dead air here). */}
      {phase === "streaming" && !text && (
        <div
          data-testid="refine-waiting"
          className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white p-3"
        >
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
            <p className="text-xs text-gray-500">
              Sending to the model… the first sections appear once it has read
              the whole snippet (10–20s for long ones).
            </p>
          </div>
          <button
            type="button"
            onClick={cancel}
            data-testid="refine-stop"
            className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Streaming / result: blocks appear as they complete; completed blocks
          are tappable to play right away. */}
      {text && (
        <div className="mt-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-xs text-gray-500">
              {phase === "streaming"
                ? `Refining… ${completeCount} section${completeCount === 1 ? "" : "s"} ready — tap one to listen`
                : "Review the refined version — tap a section to listen"}
            </p>
            {phase === "streaming" && (
              <span className="flex shrink-0 items-center gap-2">
                <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
                <button
                  type="button"
                  onClick={cancel}
                  data-testid="refine-stop"
                  className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
              </span>
            )}
          </div>
          <div data-testid="refine-stream" className={proseClass}>
            {segments.map((seg, i) => {
              const complete = i < completeCount;
              return (
                <div
                  key={i}
                  data-testid={`refine-seg-${i}`}
                  onClick={complete ? () => playSegment(i) : undefined}
                  title={complete ? "Tap to play this section" : undefined}
                  data-active={activeSeg === i ? "true" : undefined}
                  className={`-mx-2 rounded-md px-2 transition-colors ${
                    complete ? "cursor-pointer hover:bg-violet-50" : "opacity-60"
                  } ${activeSeg === i ? "bg-amber-100" : loadingSeg === i ? "bg-violet-100" : ""}`}
                  dangerouslySetInnerHTML={{ __html: renderMarkdownClient(seg.raw) }}
                />
              );
            })}
          </div>
          {phase === "done" && (
            <div className="sticky bottom-16 mt-4 rounded-lg border border-gray-200 bg-white/95 p-2 backdrop-blur">
              {/* Iterate: run ANOTHER refinement pass on the text above (not
                  the original body), guided by fresh instructions. */}
              <div className="flex items-end gap-2">
                <textarea
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="Further instructions… e.g. Also spell out acronyms."
                  data-testid="refine-iterate-instructions"
                  className="h-12 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-violet-500"
                />
                <button
                  type="button"
                  onClick={() => run(text)}
                  data-testid="refine-iterate"
                  className="shrink-0 rounded-lg border border-violet-300 px-3 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50"
                >
                  ↻ Refine further
                </button>
              </div>
              <div className="mt-2 flex justify-end gap-2 border-t border-gray-100 pt-2">
                <button
                  type="button"
                  onClick={discard}
                  data-testid="refine-discard"
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={accept}
                  data-testid="refine-accept"
                  className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700"
                >
                  Accept
                </button>
              </div>
            </div>
          )}
          {phase === "busy" && <p className="mt-3 text-sm text-gray-500">Saving…</p>}
        </div>
      )}
    </div>
  );
}
