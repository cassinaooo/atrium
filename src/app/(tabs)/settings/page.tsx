import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { getUserProfile } from "@/lib/db";
import ProfileSettings from "@/components/ProfileSettings";
import NotificationSettings from "@/components/NotificationSettings";

// Settings is now a primary bottom-nav tab (the shell — masthead + bottom nav —
// comes from `(tabs)/layout`). Page title sits left (`.rule-flourish`); the
// section labels are right-aligned to separate them from the title.
export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const profile = session.user.id ? await getUserProfile(session.user.id) : null;
  const name = profile?.name ?? session.user.name ?? "";
  const email = profile?.email ?? session.user.email ?? "";

  return (
    <>
      <div className="rule-flourish" data-testid="settings-title">
        Settings
      </div>

      <div className="label" style={{ margin: "10px 4px 8px", textAlign: "right" }}>
        Profile
      </div>
      <section data-testid="settings-section-profile" className="setting-card">
        <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
          <ProfileSettings initialName={name} email={email} />
        </div>
      </section>

      <div className="label" style={{ margin: "22px 4px 8px", textAlign: "right" }}>
        Notifications
      </div>
      <section data-testid="settings-section-notifications" className="setting-card">
        <NotificationSettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px", textAlign: "right" }}>
        About
      </div>
      <section className="setting-card">
        <div className="setting-row">
          <span style={{ flex: 1, fontSize: 14, color: "var(--ink-soft)" }}>Reader</span>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>v1</span>
        </div>
      </section>
    </>
  );
}
