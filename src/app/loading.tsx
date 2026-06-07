import MainNav from "@/components/MainNav";
import { HeaderSkeleton, ListSkeleton } from "@/components/skeletons";

// Instant shell on navigation to the Links tab: header + tabs paint immediately
// (the tabs stay interactive), the list streams in behind a skeleton.
export default function Loading() {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
      <HeaderSkeleton />
      <MainNav />
      <div className="flex-1 max-w-2xl w-full mx-auto">
        <ListSkeleton />
      </div>
    </div>
  );
}
