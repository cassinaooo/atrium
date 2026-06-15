import Link from "next/link";
import { auth, signOut } from "@/auth";
import { getUserProfile } from "@/lib/db";
import UserMenu from "./UserMenu";
import BackButton from "./BackButton";

// Shared top bar — ONE treatment on every screen (the `.masthead`: fully opaque
// with a short opacity gradient below it and no divider). Tab screens get the
// word-mark on the left; detail screens pass `back` for the in-app ‹ (the only
// back affordance in an installed iOS PWA) and optionally a `center` label
// (Article / Passage). The avatar/user-menu sits on the right.
export default async function AppHeader({
  back = false,
  center,
}: {
  back?: boolean;
  center?: string;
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
      {back ? (
        <BackButton />
      ) : (
        <Link href="/" className="wordmark" style={{ fontSize: 18 }}>
          Reader
        </Link>
      )}
      {center ? (
        <span className="wordmark" style={{ fontSize: 13 }}>
          {center}
        </span>
      ) : null}
      <UserMenu name={displayName} avatarUrl={avatarUrl} signOutAction={doSignOut} />
    </header>
  );
}
