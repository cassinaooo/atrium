import type { Metadata, Viewport } from "next";
import { Inter, Source_Serif_4 } from "next/font/google";
import "./globals.css";
import { MockStoreProvider } from "@/proto/mock/store";
import { PlayerProvider } from "@/proto/mock/player";
import { UIProvider } from "@/app/_components/UIProvider";

// ATRIUM type system: Inter (precise grotesque) for UI + headings, Source Serif 4
// (warm reading serif) for body — a gallery's sans/serif contrast.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  variable: "--font-source-serif",
  style: ["normal", "italic"],
});

export const metadata: Metadata = {
  title: "Atrium — a quiet place to read, and be read to",
  description: "Save what you mean to read. Then let it be read aloud.",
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
    <html lang="en" className={`${inter.variable} ${sourceSerif.variable}`}>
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
