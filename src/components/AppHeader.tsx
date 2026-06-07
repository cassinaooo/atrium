import { auth, signOut } from "@/auth";
import { getUserProfile } from "@/lib/db";
import UserMenu from "./UserMenu";
import BackButton from "./BackButton";

// Shared top bar (user menu, optional back button) used across the app. The
// "Reader" word-mark was dropped — the tabs below already orient the user, and
// detail screens get a back button (`back`) in its place for iOS a11y.
export default async function AppHeader({ back = false }: { back?: boolean }) {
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
    <nav className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
      {back ? <BackButton /> : <span aria-hidden />}
      <UserMenu name={displayName} avatarUrl={avatarUrl} signOutAction={doSignOut} />
    </nav>
  );
}
