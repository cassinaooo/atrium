import { auth, signOut } from "@/auth";
import { getUserProfile } from "@/lib/db";
import UserMenu from "./UserMenu";
import BackButton from "./BackButton";
import MastheadTitle from "./MastheadTitle";

// Shared top bar — ONE treatment on every screen (the `.masthead`: fully opaque
// with a short opacity gradient below it and no divider). The page title lives
// IN the bar as "Atrium · {Section}" (derived from the route on tab screens,
// passed via `section` on detail screens). Detail screens also pass `back` for
// the in-app ‹ (the only back affordance in an installed iOS PWA). The
// avatar/user-menu sits on the right.
export default async function AppHeader({
  back = false,
  section,
}: {
  back?: boolean;
  section?: string;
}) {
  const session = await auth();
  const profile = session?.user?.id ? await getUserProfile(session.user.id) : null;
  const displayName =
    profile?.name || session?.user?.name || session?.user?.email || "You";
  const avatarUrl = profile?.avatar_url || session?.user?.image || null;

  async function doSignOut() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <header className="masthead">
      <div className="masthead-left">
        {back && <BackButton />}
        <MastheadTitle section={section} brand={!back} />
      </div>
      <UserMenu name={displayName} avatarUrl={avatarUrl} signOutAction={doSignOut} />
    </header>
  );
}
