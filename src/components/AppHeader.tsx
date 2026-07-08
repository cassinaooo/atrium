import BackButton from "./BackButton";
import MastheadTitle from "./MastheadTitle";

// Shared top bar — ONE treatment on every screen (the `.masthead`: fully opaque
// with a short opacity gradient below it and no divider). The page title lives
// IN the bar as "Atrium · {Section}" (derived from the route on tab screens,
// passed via `section` on detail screens). Detail screens also pass `back` for
// the in-app ‹ (the only back affordance in an installed iOS PWA).
//
// The account avatar / user menu that used to sit on the right was removed: it
// duplicated the Settings bottom-nav tab and added a stray, semantically-empty
// focus stop for screen readers. Sign off now lives in Settings.
export default function AppHeader({
  back = false,
  section,
}: {
  back?: boolean;
  section?: string;
}) {
  return (
    <header className="masthead">
      <div className="masthead-left">
        {back && <BackButton />}
        <MastheadTitle section={section} brand={!back} />
      </div>
    </header>
  );
}
