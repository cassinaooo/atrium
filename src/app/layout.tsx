import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { PlayerProvider } from "@/context/PlayerProvider";
import { ShareProvider } from "@/context/ShareProvider";
import WebVitalsReporter from "@/components/WebVitalsReporter";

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
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${geist.variable} h-full overflow-x-hidden`}>
      <body className="h-full font-sans antialiased overflow-x-hidden">
        <PlayerProvider>
          <ShareProvider>{children}</ShareProvider>
        </PlayerProvider>
        {/* Client instrumentation: Vercel Analytics (events) + Speed Insights
            (vitals dashboard) + our seam's Web Vitals reporter. All no-op off
            Vercel / without keys. */}
        <Analytics />
        <SpeedInsights />
        <WebVitalsReporter />
        <script dangerouslySetInnerHTML={{ __html: `
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js');
          }
        `}} />
      </body>
    </html>
  );
}
