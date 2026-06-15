"use client";

import { useSharedItems } from "@/context/SharedContext";
import SharedCard from "./SharedCard";
import { ListSkeleton } from "./skeletons";
import NotificationExplainerGate from "./NotificationExplainerGate";

// The Inbox: items other users sent to this account (the /shared route, kept).
// A flat list of received cards, most-recent first (server order). Accept = "To
// collection"; ✕ = Dismiss.
export default function SharedList() {
  const { shares, loading } = useSharedItems();

  return (
    <>
      <div className="rule-flourish">Inbox</div>

      {loading ? (
        <ListSkeleton />
      ) : shares.length === 0 ? (
        <div className="empty" data-testid="shared-empty">
          <div className="glyph">▢</div>
          <p style={{ marginTop: 10 }}>
            Nothing in your inbox. When a friend sends you something, it appears here.
          </p>
        </div>
      ) : (
        <div className="list">
          {/* Conditional pre-permission surface: only fires when the client saw
              the Home explainer, isn't granted, and has ≥1 received share. */}
          <NotificationExplainerGate surface="shared" hasReceivedShares={shares.length > 0} />
          {shares.map((s) => (
            <SharedCard key={s.id} share={s} />
          ))}
        </div>
      )}
    </>
  );
}
