import { CARD_RADIUS } from "@/lib/nested-radius";

// Shared loading skeletons. Used both by route-level loading.tsx (instant shell
// on navigation) and by list components while their client fetch is in flight,
// so the placeholder matches the real card geometry (4px radius, ~64px row).

export function CardSkeleton() {
  return (
    <div
      style={{ borderRadius: CARD_RADIUS }}
      className="h-[68px] border border-gray-200 bg-gray-200 skeleton"
    />
  );
}

export function ListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div data-testid="list-skeleton" className="flex flex-col gap-3 p-4">
      {Array.from({ length: count }).map((_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}

// Full content-area fallback for a tab list route (the bare list, no top bar).
// Shared by the per-tab loading.tsx files so they don't drift; the Links tab
// wraps this below its AddItemBar placeholder.
export function ListPageSkeleton() {
  return (
    <div className="flex-1 max-w-2xl w-full mx-auto">
      <ListSkeleton />
    </div>
  );
}

// Static top-bar placeholder (matches AppHeader's height/border) for route
// loading fallbacks, which can't await the real async AppHeader.
export function HeaderSkeleton() {
  return (
    <div className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
      <span />
      <div className="h-8 w-8 skeleton rounded-full bg-gray-300" />
    </div>
  );
}

// The snippet reading view, pre-content: title + action buttons + a few
// paragraph lines. Shown instantly on open while the server loads the snippet.
export function SnippetViewSkeleton() {
  return (
    <div data-testid="snippet-skeleton" className="mx-auto w-full max-w-2xl flex-1 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="h-7 w-3/5 skeleton rounded bg-gray-300" />
        <div className="h-9 w-9 flex-shrink-0 skeleton rounded-lg bg-gray-300" />
      </div>
      <div className="mt-6 space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-4 skeleton rounded bg-gray-200"
            style={{ width: `${[100, 96, 88, 100, 72, 90][i]}%` }}
          />
        ))}
      </div>
    </div>
  );
}
