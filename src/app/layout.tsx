import type { Metadata, Viewport } from "next";
import { Fraunces, Spectral } from "next/font/google";
import "./globals.css";
import { MockStoreProvider } from "@/proto/mock/store";
import { PlayerProvider } from "@/proto/mock/player";
import { UIProvider } from "@/app/_components/UIProvider";

// LECTERN type system: Fraunces (characterful old-style display serif) +
// Spectral (a warm, readable text serif for body & reading).
const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  axes: ["opsz", "SOFT"],
});
const spectral = Spectral({
  subsets: ["latin"],
  variable: "--font-spectral",
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  title: "Lectern — a reading room that reads to you",
  description: "Save what you mean to read. Then let the room read it aloud.",
};

export const viewport: Viewport = {
  themeColor: "#97742f",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${spectral.variable}`}>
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
