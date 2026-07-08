"use client";

import { useSharedItems } from "@/context/SharedContext";
import SharedCard from "./SharedCard";
import { ListSkeleton } from "./skeletons";
import InboxNotificationGate from "./InboxNotificationGate";

// The Inbox: items other users sent to this account (the /shared route, kept).
// A flat list of received cards, most-recent first (server order). Accept = "To
// collection"; ✕ = Dismiss.
export default function SharedList() {
  const { shares, loading } = useSharedItems();

  return (
    <>
      {/* The notification pre-permission ask lives here now (moved off Home so the
          first Home render stays calm). Mounted once the Inbox has loaded — even on
          an empty inbox — so the unconditional first-visit opportunity can fire; it
          also carries the share-gated second opportunity. */}
      {!loading && <InboxNotificationGate hasReceivedShares={shares.length > 0} />}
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
          {shares.map((s) => (
            <SharedCard key={s.id} share={s} />
          ))}
        </div>
      )}
    </>
  );
}
