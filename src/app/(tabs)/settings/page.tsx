import Link from "next/link";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { getUserProfile } from "@/lib/db";
import ProfileSettings from "@/components/ProfileSettings";
import TextToSpeechSettings from "@/components/TextToSpeechSettings";
import SubscriptionSettings from "@/components/SubscriptionSettings";
import NotificationSettings from "@/components/NotificationSettings";
import FeatureSettings from "@/components/FeatureSettings";
import AccessibilitySettings from "@/components/AccessibilitySettings";
import DisplaySettings from "@/components/DisplaySettings";
import MCPSettings from "@/components/MCPSettings";
import InstallSettings from "@/components/InstallSettings";
import DeleteAccountButton from "@/components/DeleteAccountButton";
import { signOutAction } from "@/app/actions/auth-actions";
import { resolveSlot } from "@/lib/tts-config";
import { isBillingDisabled } from "@/lib/subscription-access";

// Settings is now a primary bottom-nav tab (the shell — masthead + bottom nav —
// comes from `(tabs)/layout`). Page title sits left (`.rule-flourish`); the
// section labels are right-aligned to separate them from the title.
export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const profile = session.user.id ? await getUserProfile(session.user.id) : null;
  const name = profile?.name ?? session.user.name ?? "";
  const email = profile?.email ?? session.user.email ?? "";
  const slot = resolveSlot(profile?.tts_voice);

  return (
    <>
      <h1 className="sr-only">Settings</h1>
      <div className="label" data-testid="settings-title" style={{ margin: "4px 4px 8px" }}>
        Profile
      </div>
      <section data-testid="settings-section-profile" className="setting-card">
        <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
          <ProfileSettings initialName={name} email={email} />
        </div>
      </section>

      {!isBillingDisabled() && (
        <>
          <div className="label" style={{ margin: "22px 4px 8px" }}>
            Subscription
          </div>
          <section data-testid="settings-section-subscription" className="setting-card">
            <SubscriptionSettings />
          </section>
        </>
      )}

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Text to speech
      </div>
      <section data-testid="settings-section-tts" className="setting-card">
        <TextToSpeechSettings initialSlot={slot} />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Notifications
      </div>
      <section data-testid="settings-section-notifications" className="setting-card">
        <NotificationSettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Display
      </div>
      <section data-testid="settings-section-display" className="setting-card">
        <DisplaySettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Accessibility
      </div>
      <section data-testid="settings-section-accessibility" className="setting-card">
        <AccessibilitySettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Features
      </div>
      <section data-testid="settings-section-features" className="setting-card">
        <FeatureSettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Connector
      </div>
      <section data-testid="settings-section-mcp" className="setting-card">
        <MCPSettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        App
      </div>
      <section data-testid="settings-section-install" className="setting-card">
        <InstallSettings />
      </section>

      <div className="label" style={{ margin: "22px 4px 8px" }}>
        About
      </div>
      <section className="setting-card">
        <div className="setting-row">
          <span style={{ flex: 1, fontSize: 14, color: "var(--ink-soft)" }}>Atrium</span>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>v1</span>
        </div>
        {/* Legal documents, always reachable from within the app. */}
        <div className="setting-row">
          <Link href="/privacy" className="setting-link">
            Privacy Policy
          </Link>
        </div>
        <div className="setting-row">
          <Link href="/terms" className="setting-link">
            Terms of Service
          </Link>
        </div>
      </section>

      {/* Sign off — the LAST item. Moved here from the (now removed) top-bar avatar
          menu: Settings is already a bottom-nav tab, so the avatar was a redundant
          extra interaction. `signOutAction` clears the session and redirects to "/". */}
      <div className="label" style={{ margin: "22px 4px 8px" }}>
        Account
      </div>
      <section data-testid="settings-section-account" className="setting-card">
        <form action={signOutAction}>
          <button
            type="submit"
            data-testid="settings-signout"
            className="setting-signout"
          >
            Sign off
          </button>
        </form>
        {/* Self-serve account deletion (the deletion right stated in the Privacy
            Policy). Confirm-gated + irreversible; signs the user out on success. */}
        <DeleteAccountButton />
      </section>
    </>
  );
}
