import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";
import { PlayerProvider } from "@/context/PlayerProvider";
import { ShareProvider } from "@/context/ShareProvider";
import { ListPickerProvider } from "@/context/ListPickerProvider";
import { ConfirmProvider } from "@/context/ConfirmProvider";
import { ReaderProvider } from "@/context/ReaderProvider";
import { VoiceProvider } from "@/context/VoiceProvider";
import { SubscriptionProvider } from "@/context/SubscriptionProvider";
import { getUserSubscription } from "@/lib/subscription-access";
import WebVitalsReporter from "@/components/WebVitalsReporter";
import PostHogIdentifier from "@/components/PostHogIdentifier";
import { auth } from "@/auth";
import PushRegistrar from "@/components/PushRegistrar";
import SkeletonPulseSync from "@/components/SkeletonPulseSync";
import HapticsProvider from "@/components/HapticsProvider";
import VersionWatch from "@/components/VersionWatch";
import OfflineBanner from "@/components/OfflineBanner";
import OfflineManifestSync from "@/components/OfflineManifestSync";
import ReaderFontApplier from "@/components/ReaderFontApplier";

// ATRIUM type system: Inter (precise grotesque) for UI + headings, Source Serif 4
// (warm reading serif) for the reading body — a gallery's sans/serif contrast.
// display:"optional" avoids the post-load font SWAP (the top-bar word-mark
// flashing system-ui → Inter on refresh): the browser uses the metric-matched
// fallback only if the font isn't ready within ~100ms, and never swaps afterward;
// once cached (the common refresh case) the real font paints immediately.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "optional" });
const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-source-serif",
  style: ["normal", "italic"],
  display: "optional",
});

// Absolute base for OG/icon URLs in <head> so social cards resolve on preview +
// prod (Vercel injects the URL envs); falls back to localhost in dev.
const siteUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : "http://localhost:3000";

const APP_NAME = "Atrium";
const APP_TAGLINE = "A quiet place to read — and be read to.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: APP_NAME,
  description: APP_TAGLINE,
  applicationName: APP_NAME,
  // Next metadata URLs are NOT basePath-prefixed — spell out /app.
  manifest: "/app/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: APP_NAME,
  },
  openGraph: {
    type: "website",
    siteName: APP_NAME,
    title: APP_NAME,
    description: APP_TAGLINE,
  },
  twitter: {
    card: "summary_large_image",
    title: APP_NAME,
    description: APP_TAGLINE,
  },
};

export const viewport: Viewport = {
  themeColor: "#fdfaf7",
  width: "device-width",
  initialScale: 1,
  // No `maximumScale`/`user-scalable` cap — low-vision users must be able to
  // pinch-zoom the page (WCAG 1.4.4 Resize Text). See docs/accessibility-audit.md.
  // Draw under the rounded corners / notch / home indicator so that
  // `env(safe-area-inset-*)` resolves to real values on iOS. Without this the
  // insets are 0 and edge-anchored controls (the MiniPlayer + the snippet
  // Play button) sit under the rounded display corner and become hard to tap.
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Read the session here so PostHog can identify the user by their internal
  // (non-PII) id. auth() is request-cached; the app is largely dynamic already.
  const session = await auth();
  // Server-derive the subscription tier so the first client render already knows
  // whether to gate audio/refine (no flash). Defaults to demo for a signed-out /
  // lookup-miss render — the generous side.
  const subscription = session?.user?.id
    ? await getUserSubscription(session.user.id)
    : { tier: "demo" as const };
  // This layout also wraps the signed-out shell (the login page, /privacy, /terms).
  // Client effects that call session-only APIs take this so they stay quiet there —
  // an unauthenticated call can only 401, and apiFetch reports every non-2xx to
  // Sentry, which made the login page the app's top production error source.
  const signedIn = Boolean(session?.user?.id);
  return (
    <html lang="en" className={`${inter.variable} ${sourceSerif.variable} h-full overflow-x-hidden`}>
      <body className="h-full antialiased overflow-x-hidden">
        {/* In-flow sticky strip at the very top — pushes the sticky masthead down
            when offline instead of covering it. Renders nothing while online. */}
        <OfflineBanner />
        <ConfirmProvider>
          <VoiceProvider signedIn={signedIn}>
            <SubscriptionProvider initial={subscription}>
              <PlayerProvider>
                <ShareProvider>
                {/* ListPickerProvider owns the "Add to list" dialog — card menus on any
                    screen and the reading view open it via useListPicker(). */}
                <ListPickerProvider>
                {/* ReaderProvider owns the instant passage overlay — it wraps the app so
                    a card on any tab can open a passage with no server round-trip. */}
                <ReaderProvider>{children}</ReaderProvider>
                </ListPickerProvider>
                </ShareProvider>
              </PlayerProvider>
            </SubscriptionProvider>
          </VoiceProvider>
        </ConfirmProvider>
        {/* Keeps the service worker's "downloaded snippets" manifest in sync so it
            serves only downloaded passages offline. No-op without a SW. */}
        <OfflineManifestSync />
        {/* Client instrumentation: forward Web Vitals through the telemetry seam
            (→ Sentry logs). No-op without a Sentry DSN. */}
        <WebVitalsReporter />
        {/* Identify the user to PostHog by their internal (non-PII) id so product
            analytics (funnels/retention) is per-user. No-op without PostHog. */}
        <PostHogIdentifier userId={session?.user?.id ?? null} />
        {/* Registers this browser for Web Push (incoming-share notifications).
            No-op without push support / a configured VAPID key / permission. */}
        <PushRegistrar signedIn={signedIn} />
        {/* Anchor every skeleton pulse to the document timeline so the
            loading.tsx → client-list skeleton handoff doesn't restart (flash)
            the animation on remount. */}
        <SkeletonPulseSync />
        {/* Applies the on-device reading-view font size (Settings → Display) onto
            the document root as `--reader-font-size`, and keeps it in sync when the
            control changes it. No-op for the default size (CSS fallback matches). */}
        <ReaderFontApplier />
        {/* Client-freshness: reload an open/returning client onto a new deploy
            (handles the bfcache / long-lived-PWA staleness the no-op SW can't).
            No-op in dev / tokenless builds. */}
        <VersionWatch />
        {/* One global pointerdown listener → a `hard` haptic on every tap that
            changes UI/system state (buttons, cards, nav, menu items, toggles).
            No-op without navigator.vibrate (iOS). See src/lib/haptics.ts. */}
        <HapticsProvider />
        {/* ColorLab (src/components/ColorLab.tsx) is a dev-only palette tweaker —
            intentionally NOT mounted so it's tree-shaken out of the bundle. It
            adds no external deps; re-add <ColorLab /> here to use it again. */}
        <script dangerouslySetInnerHTML={{ __html: `
          if ('serviceWorker' in navigator) {
            // Scope must be "/app" (not the default "/app/") so the SW controls
            // the start_url itself; paired with the Service-Worker-Allowed
            // header in next.config.ts.
            navigator.serviceWorker.register('/app/sw.js', { scope: '/app' });
            // One-time migration: kill any pre-/app registration at the origin
            // root. Its push subscription dies with it — otherwise the old SW
            // keeps firing share notifications ALONGSIDE the new one (double
            // notifications), and its stale shell cache lingers.
            navigator.serviceWorker.getRegistrations().then(function (regs) {
              regs.forEach(function (r) {
                if (new URL(r.scope).pathname === '/') r.unregister();
              });
            }).catch(function () {});
          }
        `}} />
      </body>
    </html>
  );
}
