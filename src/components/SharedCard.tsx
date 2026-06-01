"use client";

import { useState } from "react";
import { useDrag } from "@use-gesture/react";
import type { Share } from "@/lib/shares-db";
import type { LinkPayload, SnippetPayload } from "@/lib/share-payload";
import { useSharedItems } from "@/context/SharedContext";
import { usePlayer } from "@/context/PlayerProvider";
import { sharedSnippetAudioUrl } from "@/lib/snippet-audio";
import { bodyPreview } from "@/lib/snippet-stats";
import { firstName } from "@/lib/display-name";
import { LinkTypeBadge } from "./ItemCard";
import { SnippetTypeBadge } from "./SnippetCard";

// Distance (px) to trigger an action (matches ItemCard/SnippetCard).
const THRESHOLD = 80;

interface Props {
  share: Share;
}

// A received share. NOTE the swipe mapping is the spec's, which is the INVERSE
// of the rest of the app:
//   swipe LEFT  -> accept: move into the recipient's own tab (snippet→Snippets,
//                  link→Links)
//   swipe RIGHT -> reject: delete from the recipient's account (sender's
//                  original is untouched)
export default function SharedCard({ share }: Props) {
  const { acceptShare, rejectShare } = useSharedItems();
  const { state, playSnippet, toggle } = usePlayer();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const isSnippet = share.item_type === "snippet";
  const title =
    (share.payload as { title?: string }).title ||
    (isSnippet ? "Untitled snippet" : "Shared link");
  const preview = isSnippet
    ? bodyPreview((share.payload as SnippetPayload).body_markdown, 140)
    : (share.payload as LinkPayload).excerpt;
  const destination = isSnippet ? "Snippets" : "Links";

  // In-tab playback for snippet shares (before accepting). The track id is the
  // share id; its TTS URL hits the sender's already-generated audio via the
  // content-addressed cache.
  const isCurrent = state.tracks[state.currentIndex]?.id === share.id;
  const isPlaying = isCurrent && state.isPlaying;
  function handlePlay(e: React.MouseEvent) {
    e.stopPropagation();
    if (isCurrent) {
      toggle();
    } else {
      playSnippet({
        id: share.id,
        title,
        url: sharedSnippetAudioUrl(share.id, share.audioVersion ?? ""),
      });
    }
  }

  const bind = useDrag(
    ({ movement: [mx], last, velocity: [vx] }) => {
      if (last) {
        const triggered = Math.abs(mx) > THRESHOLD || Math.abs(vx) > 0.5;
        if (triggered && mx < 0) {
          // accept (move into native tab)
          setOffsetX(-600);
          setTimeout(() => acceptShare(share.id), 220);
        } else if (triggered && mx > 0) {
          // reject (delete)
          setOffsetX(600);
          setTimeout(() => rejectShare(share.id), 220);
        } else {
          setOffsetX(0);
        }
        setDragging(false);
      } else {
        setOffsetX(mx);
        setDragging(true);
      }
    },
    { axis: "x", filterTaps: true }
  );

  return (
    <div className="relative overflow-hidden rounded-xl" data-testid="shared-card">
      {/* Action hint. Swiping left reveals the right edge (accept/move, green);
          swiping right reveals the left edge (reject/delete, red). */}
      <div
        className={`absolute inset-0 flex items-center ${
          offsetX <= 0
            ? "justify-end pr-5 bg-emerald-500"
            : "justify-start pl-5 bg-red-500"
        }`}
      >
        <span className="text-white text-sm font-medium select-none" aria-hidden>
          {offsetX <= 0 ? `➜ Move to ${destination}` : "🗑 Delete"}
        </span>
      </div>

      <div
        {...bind()}
        data-testid="shared-card-body"
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: dragging ? "none" : "transform 0.28s cubic-bezier(0.25,0.46,0.45,0.94)",
          touchAction: "pan-y",
          userSelect: "none",
          willChange: "transform",
        }}
        className="rounded-xl border bg-white p-4 shadow-sm"
      >
        <div className="flex items-start justify-between gap-2">
          <span className="font-medium text-gray-900 line-clamp-2 leading-snug">
            {title}
          </span>
          {isSnippet ? <SnippetTypeBadge /> : <LinkTypeBadge />}
        </div>

        {preview && (
          <p className="mt-1 text-sm text-gray-500 line-clamp-3">{preview}</p>
        )}

        <div className="mt-2 flex items-end justify-between gap-2">
          <span
            data-testid="shared-by"
            className="min-w-0 truncate text-xs text-gray-400"
          >
            Shared by {firstName(share.sender_name)}
          </span>

          {isSnippet && (
            <button
              type="button"
              data-testid="shared-play"
              aria-label={isPlaying ? "Pause" : "Play"}
              onClick={handlePlay}
              className="flex-shrink-0 rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
            >
              {isPlaying ? "❚❚ Pause" : "▶ Play"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
