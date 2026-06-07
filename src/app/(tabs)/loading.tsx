import { ListSkeleton } from "@/components/skeletons";

// Content fallback for tab navigation. The shell (AppHeader + MainNav) is
// rendered by the persistent `(tabs)/layout.tsx`, so this only fills the content
// area below it — the header/tabs stay put (and the avatar never flashes) while
// the next tab's data streams in.
export default function Loading() {
  return (
    <div className="flex-1 max-w-2xl w-full mx-auto">
      <ListSkeleton />
    </div>
  );
}
