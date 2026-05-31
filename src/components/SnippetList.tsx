"use client";

import Link from "next/link";
import { useSnippets } from "@/context/SnippetsContext";
import { usePlayer } from "@/context/PlayerProvider";
import { snippetToTrack } from "@/lib/snippet-audio";
import SnippetCard from "./SnippetCard";

// Floating action button — opens the blank new-snippet editor. Lifts above the
// MiniPlayer when a queue is active so the two don't overlap.
function NewSnippetFab({ raised }: { raised: boolean }) {
  return (
    <Link
      href="/snippets/new"
      data-testid="new-snippet-fab"
      aria-label="New snippet"
      className={`fixed right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-3xl leading-none text-white shadow-lg active:bg-blue-700 ${
        raised ? "bottom-28" : "bottom-6"
      }`}
    >
      <span className="-mt-1">+</span>
    </Link>
  );
}

export default function SnippetList() {
  const { snippets, loading } = useSnippets();
  const { playQueue, state } = usePlayer();
  const playerActive = state.tracks.length > 0;

  return (
    <>
      <div className="flex-1 max-w-2xl w-full mx-auto">
        {loading ? (
          <div className="flex flex-col gap-3 p-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-24 rounded-xl bg-gray-100 animate-pulse" />
            ))}
          </div>
        ) : snippets.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-gray-400">
            <p className="text-4xl mb-4">✍️</p>
            <p className="text-lg font-medium">No snippets yet</p>
            <p className="text-sm mt-1">Tap + to paste or type one</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 p-4">
            <button
              type="button"
              data-testid="listen-to-all"
              onClick={() => playQueue(snippets.map(snippetToTrack), 0)}
              className="self-start rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              ▶ Listen to all
            </button>
            {snippets.map((s) => (
              <SnippetCard key={s.id} snippet={s} />
            ))}
          </div>
        )}
      </div>
      <NewSnippetFab raised={playerActive} />
    </>
  );
}
