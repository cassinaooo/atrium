"use client";

import { useRouter } from "next/navigation";
import { Back } from "./atrium-icons";
import MastheadTitle from "./MastheadTitle";
import UserMenu from "./UserMenu";
import { useProfile } from "@/context/ProfileProvider";
import { signOutAction } from "@/app/actions/auth-actions";

// The reading view's masthead — the SAME chrome whether the passage was opened as an
// instant in-app overlay (ReaderProvider, `onBack` = close it) or reached cold via the
// deep-link route (no `onBack` → the in-app ‹ walks history, the only back affordance in
// an installed iOS PWA). Mirrors AppHeader's detail-screen shape (back + "Passage" +
// avatar) but as a CLIENT component so the overlay can mount it with zero server work.
export default function ReaderHeader({ onBack }: { onBack?: () => void }) {
  const router = useRouter();
  const { name, avatarUrl } = useProfile();

  const back =
    onBack ??
    (() => {
      if (typeof window !== "undefined" && window.history.length > 1) router.back();
      else router.push("/");
    });

  return (
    <header className="masthead">
      <div className="masthead-left">
        <button
          type="button"
          data-testid="back-button"
          aria-label="Go back"
          onClick={back}
          className="icon-btn"
          style={{ marginLeft: -8 }}
        >
          <Back />
        </button>
        <MastheadTitle section="Passage" brand={false} />
      </div>
      <UserMenu name={name} avatarUrl={avatarUrl} signOutAction={signOutAction} />
    </header>
  );
}
