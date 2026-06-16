import BackButton from "@/components/BackButton";
import { SnippetViewSkeleton } from "@/components/skeletons";

// Instant reading shell on open: the masthead (back ‹) paints immediately and
// the body shows paragraph skeletons while the server loads + renders the
// passage. Opening a passage no longer blocks on the server round-trip.
export default function Loading() {
  return (
    <div className="screen">
      <header className="masthead">
        <div className="masthead-left">
          <BackButton />
          <span className="masthead-brand">
            <span className="wordmark" style={{ fontSize: 18 }}>
              Atrium
            </span>
            <span className="dot" />
            <span className="masthead-section">Passage</span>
          </span>
        </div>
        <span aria-hidden />
      </header>
      <main className="content">
        <SnippetViewSkeleton />
      </main>
    </div>
  );
}
