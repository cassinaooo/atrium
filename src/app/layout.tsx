import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { MockStoreProvider } from "@/proto/mock/store";
import { PlayerProvider } from "@/proto/mock/player";
import { UIProvider } from "@/app/_components/UIProvider";

// GALLEY type system: JetBrains Mono (all chrome, labels, titles — the brutalist
// monospace signal) + Space Grotesk (a sharp grotesque for the reading body).
const jbMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jb-mono",
  weight: ["400", "500", "700"],
});
const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  weight: ["400", "500", "700"],
});

export const metadata: Metadata = {
  title: "GALLEY — raw text, read aloud",
  description: "Save it. Hear it. No decoration.",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jbMono.variable} ${spaceGrotesk.variable}`}>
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
