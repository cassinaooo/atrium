import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";
import { PlayerProvider } from "@/context/PlayerProvider";
import { ShareProvider } from "@/context/ShareProvider";
import { ConfirmProvider } from "@/context/ConfirmProvider";
import WebVitalsReporter from "@/components/WebVitalsReporter";
import PushRegistrar from "@/components/PushRegistrar";
import SkeletonPulseSync from "@/components/SkeletonPulseSync";
import VersionWatch from "@/components/VersionWatch";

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

export const metadata: Metadata = {
  title: "Reader",
  description: "Your personal reading list",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Reader",
  },
};

export const viewport: Viewport = {
  themeColor: "#fdfaf7",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  // Draw under the rounded corners / notch / home indicator so that
  // `env(safe-area-inset-*)` resolves to real values on iOS. Without this the
  // insets are 0 and edge-anchored controls (the MiniPlayer + the snippet
  // Play button) sit under the rounded display corner and become hard to tap.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${inter.variable} ${sourceSerif.variable} h-full overflow-x-hidden`}>
      <body className="h-full antialiased overflow-x-hidden">
        <ConfirmProvider>
          <PlayerProvider>
            <ShareProvider>{children}</ShareProvider>
          </PlayerProvider>
        </ConfirmProvider>
        {/* Client instrumentation: forward Web Vitals through the telemetry seam
            (→ Sentry logs). No-op without a Sentry DSN. */}
        <WebVitalsReporter />
        {/* Registers this browser for Web Push (incoming-share notifications).
            No-op without push support / a configured VAPID key / permission. */}
        <PushRegistrar />
        {/* Anchor every skeleton pulse to the document timeline so the
            loading.tsx → client-list skeleton handoff doesn't restart (flash)
            the animation on remount. */}
        <SkeletonPulseSync />
        {/* Client-freshness: reload an open/returning client onto a new deploy
            (handles the bfcache / long-lived-PWA staleness the no-op SW can't).
            No-op in dev / tokenless builds. */}
        <VersionWatch />
        {/* ColorLab (src/components/ColorLab.tsx) is a dev-only palette tweaker —
            intentionally NOT mounted so it's tree-shaken out of the bundle. It
            adds no external deps; re-add <ColorLab /> here to use it again. */}
        <script dangerouslySetInnerHTML={{ __html: `
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js');
          }
        `}} />
      </body>
    </html>
  );
}
