import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { getUserProfile } from "@/lib/db";
import AppHeader from "@/components/AppHeader";
import MainNav from "@/components/MainNav";
import ProfileSettings from "@/components/ProfileSettings";
import NotificationSettings from "@/components/NotificationSettings";

export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const profile = session.user.id ? await getUserProfile(session.user.id) : null;
  const name = profile?.name ?? session.user.name ?? "";
  const email = profile?.email ?? session.user.email ?? "";

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
      <AppHeader back />
      <MainNav />
      <div className="flex-1 max-w-2xl w-full mx-auto p-4">
        <h2 data-testid="settings-title" className="mb-4 text-xl font-bold text-gray-900">
          Settings
        </h2>

        {/* Settings is split into sections; Profile is the first. */}
        <section
          data-testid="settings-section-profile"
          className="mb-4 rounded-xl border border-gray-200 bg-white p-4"
        >
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Profile
          </h3>
          <ProfileSettings initialName={name} email={email} />
        </section>

        <section
          data-testid="settings-section-notifications"
          className="mb-4 rounded-xl border border-gray-200 bg-white p-4"
        >
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Notifications
          </h3>
          <NotificationSettings />
        </section>
      </div>
    </div>
  );
}
