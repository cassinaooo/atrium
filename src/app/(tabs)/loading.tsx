import { ListPageSkeleton } from "@/components/skeletons";

// Content fallback for the LINKS tab (the (tabs) index) during the RSC fetch.
// The shell (AppHeader + MainNav) is rendered by the persistent
// `(tabs)/layout.tsx`, so this only fills the content area below it.
//
// Snippets / Shared / Archive each have their OWN loading.tsx (a bare list) so
// they don't inherit the bar below. The placeholder mirrors AddItemBar's sticky
// save-bar geometry exactly (same container classes + a 38px input/button row)
// so the real bar doesn't shove the list down ~56px when the page mounts.
export default function Loading() {
  return (
    <>
      <div className="sticky top-0 z-10 border-b border-gray-200 bg-white px-4 py-3">
        <div className="flex gap-2">
          <div className="h-[38px] flex-1 skeleton rounded-lg bg-gray-200" />
          <div className="h-[38px] w-16 skeleton rounded-lg bg-gray-200" />
        </div>
      </div>
      <ListPageSkeleton />
    </>
  );
}
