// Shared loading skeletons. Used both by route-level loading.tsx (instant shell
// on navigation) and by list components while their client fetch is in flight,
// so the placeholder matches the real card geometry. The `.skeleton` class
// carries the warm fill + pulse (see globals.css).

export function CardSkeleton() {
  return <div className="skeleton" style={{ height: 68, borderRadius: 2 }} />;
}

export function ListSkeleton({ count = 4 }: { count?: number }) {
  return (
    // marginTop matches the real `.list` (12px) so the skeleton doesn't sit flush.
    <div data-testid="list-skeleton" style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 12 }}>
      {Array.from({ length: count }).map((_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}

// Full content-area fallback for a tab list route (the bare list, no top bar).
export function ListPageSkeleton() {
  return <ListSkeleton />;
}

// Static top-bar placeholder (matches the masthead) for route loading fallbacks,
// which can't await the real async AppHeader.
export function HeaderSkeleton() {
  return (
    <div className="masthead">
      <span />
      <div className="skeleton" style={{ height: 34, width: 34, borderRadius: "50%" }} />
    </div>
  );
}

// The reading view, pre-content: title + a few paragraph lines. Shown instantly
// on open while the server loads the snippet.
export function SnippetViewSkeleton() {
  return (
    <div data-testid="snippet-skeleton">
      <div className="skeleton" style={{ height: 28, width: "70%", borderRadius: 2, marginTop: 8 }} />
      <div className="skeleton" style={{ height: 44, width: 160, borderRadius: 2, marginTop: 18 }} />
      <div style={{ marginTop: 24, display: "flex", flexDirection: "column", gap: 12 }}>
        {[100, 96, 88, 100, 72, 90].map((w, i) => (
          <div key={i} className="skeleton" style={{ height: 14, width: `${w}%`, borderRadius: 2 }} />
        ))}
      </div>
    </div>
  );
}
