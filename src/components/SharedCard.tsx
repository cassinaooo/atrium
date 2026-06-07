"use client";

import type { Share } from "@/lib/shares-db";
import { useSharedItems } from "@/context/SharedContext";
import { usePlayer } from "@/context/PlayerProvider";
import { sharedSnippetAudioUrl } from "@/lib/snippet-audio";
import { firstName } from "@/lib/display-name";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import { CARD_RADIUS } from "@/lib/nested-radius";
import CardThumbnail from "./CardThumbnail";
import CardActionsMenu from "./CardActionsMenu";

interface Props {
  share: Share;
}

function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// A received share, rendered with the same chrome as the Links/Snippets/Archive
// cards (CardThumbnail + uniform footer, no type badge, 4px radius) so the
// Shared tab is visually consistent with the rest of the app. Actions moved off
// swipe and into the shared 3-dots menu (CardActionsMenu): Move to {tab} =
// accept (materialize into the recipient's own list), Remove = reject. Snippet
// shares keep an in-tab Play button (hits the sender's cached audio).
export default function SharedCard({ share }: Props) {
  const { acceptShare, rejectShare } = useSharedItems();
  const { state, playSnippet, toggle } = usePlayer();

  const isSnippet = share.item_type === "snippet";
  const payload = share.payload as {
    title?: string;
    url?: string | null;
    body_markdown?: string;
  };
  const title = payload.title || (isSnippet ? "Untitled snippet" : "Shared link");
  const destination = isSnippet ? "Snippets" : "Links";

  // Footer meta mirrors the native cards: snippets show word/listen stats,
  // links show their hostname.
  const words = isSnippet ? countWords(payload.body_markdown ?? "") : 0;
  const meta = isSnippet
    ? `${words} ${words === 1 ? "word" : "words"} · ~${listenMinutes(words)} min listen`
    : hostOf(payload.url);

  // In-tab playback for snippet shares (before accepting). The track id is the
  // share id; its TTS URL hits the sender's already-generated audio via the
  // content-addressed cache.
  const isCurrent = state.tracks[state.currentIndex]?.id === share.id;
  const isPlaying = isCurrent && state.isPlaying;
  function handlePlay() {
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

  return (
    <div data-testid="shared-card" style={{ borderRadius: CARD_RADIUS }}>
      <div
        style={{ borderRadius: CARD_RADIUS, boxShadow: "0 2px 4px rgba(0,0,0,0.05)" }}
        className="relative flex items-start gap-3 border border-gray-100 bg-white p-3"
      >
        {/* Shares carry no favicon snapshot, so the app glyph stands in — keeps
            the row layout identical to a link/snippet card. */}
        <CardThumbnail src={null} padding={12} />

        <div className="min-w-0 flex-1">
          {/* Title: single line, ellipsis. pr-6 reserves room for the ⋯ menu. */}
          <span className="block truncate pr-6 text-sm font-medium text-gray-900">{title}</span>

          {/* Footer: play (snippet only) + meta on the left, attribution right. */}
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {isSnippet && (
                <button
                  type="button"
                  data-testid="shared-play"
                  aria-label={isPlaying ? "Pause" : "Play"}
                  onClick={handlePlay}
                  className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-blue-600 text-[10px] text-white hover:bg-blue-700"
                >
                  {isPlaying ? "❚❚" : "▶"}
                </button>
              )}
              <p className="min-w-0 truncate text-[11px] text-gray-400">{meta}</p>
            </div>
            <span
              data-testid="shared-by"
              className="min-w-0 flex-shrink-0 truncate text-[11px] text-gray-400"
            >
              Shared by {firstName(share.sender_name)}
            </span>
          </div>
        </div>

        {/* Overflow menu — accept (move into native tab) / reject (remove). */}
        <div className="absolute right-1 top-1">
          <CardActionsMenu
            actions={[
              {
                label: `Move to ${destination}`,
                testid: "card-menu-accept",
                onClick: () => acceptShare(share.id),
              },
              {
                label: "Remove",
                testid: "card-menu-reject",
                danger: true,
                onClick: () => rejectShare(share.id),
              },
            ]}
          />
        </div>
      </div>
    </div>
  );
}
