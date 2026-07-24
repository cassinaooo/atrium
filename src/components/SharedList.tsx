"use client";

import { useSharedItems } from "@/context/SharedContext";
import CollectionRow from "./CollectionRow";
import { ListSkeleton } from "./skeletons";
import InboxNotificationGate from "./InboxNotificationGate";

// The Inbox (the /inbox route): shares other users sent to this account, as
// MATERIALIZED rows rendered with the SAME CollectionRow the Collection and
// Archive use — only the menu differs (Save / Dismiss) and the meta line shows
// "from {sender}" instead of listening time / host.
export default function SharedList() {
  const { entries, loading, saveEntry, dismissEntry } = useSharedItems();

  return (
    <>
      {/* The notification pre-permission ask lives here now (moved off Home so the
          first Home render stays calm). Mounted once the Inbox has loaded — even on
          an empty inbox — so the unconditional first-visit opportunity can fire; it
          also carries the share-gated second opportunity. */}
      {!loading && <InboxNotificationGate hasReceivedShares={entries.length > 0} />}
      {loading ? (
        <ListSkeleton />
      ) : entries.length === 0 ? (
        <div className="empty" data-testid="shared-empty">
          <div className="glyph">▢</div>
          <p style={{ marginTop: 10 }}>
            Nothing in your inbox. When a friend sends you something, it appears here.
          </p>
        </div>
      ) : (
        <div className="list">
          {entries.map((e) => (
            <CollectionRow
              key={e.shareId}
              entry={
                e.kind === "article"
                  ? { kind: "article", id: e.item!.id, order: 0, item: e.item! }
                  : e.kind === "list"
                    ? { kind: "list", id: e.list!.id, order: 0, list: e.list! }
                    : { kind: "passage", id: e.snippet!.id, order: 0, snippet: e.snippet! }
              }
              variant="inbox"
              inboxActions={{
                onSave: () => saveEntry(e.shareId),
                onDismiss: () => dismissEntry(e.shareId),
              }}
            />
          ))}
        </div>
      )}
    </>
  );
}
