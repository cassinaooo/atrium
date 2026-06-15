import type { Metadata, Viewport } from "next";
import { IBM_Plex_Serif, IBM_Plex_Mono } from "next/font/google";
import "./globals.css";
import { MockStoreProvider } from "@/proto/mock/store";
import { PlayerProvider } from "@/proto/mock/player";
import { UIProvider } from "@/app/_components/UIProvider";

// CARREL type system: IBM Plex Serif (reading) + IBM Plex Mono (labels, counts,
// timecodes) — a serious instrument panel for listening.
const plexSerif = IBM_Plex_Serif({
  subsets: ["latin"],
  variable: "--font-plex-serif",
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
});
const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  variable: "--font-plex-mono",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "Carrel — a desk for deep reading, and listening",
  description: "Save what you mean to read. Then let it be read aloud at your desk.",
};

export const viewport: Viewport = {
  themeColor: "#ece5d6",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plexSerif.variable} ${plexMono.variable}`}>
      <body>
        <MockStoreProvider>
          <PlayerProvider>
            <UIProvider>{children}</UIProvider>
          </PlayerProvider>
        </MockStoreProvider>
      </body>
    </html>
  );
}
