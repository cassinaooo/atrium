"use client";

import { useSharedItems } from "@/context/SharedContext";
import SharedCard from "./SharedCard";

// "Shared with me": items other users sent to this account. Visually similar to
// Archive — a flat list of received cards, most-recent first (server order).
// Swipe left to keep (move to the native tab), swipe right to delete.
export default function SharedList() {
  const { shares, loading } = useSharedItems();

  if (loading) {
    return (
      <div className="flex flex-col gap-3 p-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-20 rounded-xl bg-gray-100 animate-pulse" />
        ))}
      </div>
    );
  }

  if (shares.length === 0) {
    return (
      <div
        className="flex flex-col items-center justify-center py-24 text-gray-400"
        data-testid="shared-empty"
      >
        <p className="text-4xl mb-4">📬</p>
        <p className="text-lg font-medium">Nothing shared with you yet</p>
        <p className="text-sm mt-1">
          When someone shares a link or snippet, it lands here
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      {shares.map((s) => (
        <SharedCard key={s.id} share={s} />
      ))}
    </div>
  );
}
