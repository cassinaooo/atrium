import { auth, signOut } from "@/auth";
import { getUserProfile } from "@/lib/db";
import UserMenu from "./UserMenu";

// Shared top bar (app title + user menu) used across the main tab routes.
export default async function AppHeader() {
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
      <h1 className="font-bold text-gray-900 text-lg">Reader</h1>
      <UserMenu name={displayName} avatarUrl={avatarUrl} signOutAction={doSignOut} />
    </nav>
  );
}
