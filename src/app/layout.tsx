import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { PlayerProvider } from "@/context/PlayerProvider";
import { ShareProvider } from "@/context/ShareProvider";
import { ConfirmProvider } from "@/context/ConfirmProvider";
import WebVitalsReporter from "@/components/WebVitalsReporter";
import PushRegistrar from "@/components/PushRegistrar";
import SkeletonPulseSync from "@/components/SkeletonPulseSync";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });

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
  themeColor: "#2563eb",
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
    <html lang="en" className={`${geist.variable} h-full overflow-x-hidden`}>
      <body className="h-full font-sans antialiased overflow-x-hidden">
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
        <script dangerouslySetInnerHTML={{ __html: `
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js');
          }
        `}} />
      </body>
    </html>
  );
}
