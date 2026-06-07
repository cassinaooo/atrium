import BackButton from "@/components/BackButton";
import { SnippetViewSkeleton } from "@/components/skeletons";

// Instant snippet shell on open: the back-button header paints immediately and
// the body shows paragraph skeletons while the server loads + renders the
// snippet. Opening a snippet no longer blocks on the server round-trip.
export default function Loading() {
  return (
    <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
      <nav className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
        <BackButton />
        <div className="h-8 w-8 animate-pulse rounded-full bg-gray-200" />
      </nav>
      <SnippetViewSkeleton />
    </div>
  );
}
