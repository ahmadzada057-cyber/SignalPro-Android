import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "SIGNAL PRO VIP — Institutional Trading Intelligence",
  description:
    "Liquidity heatmaps, whale tracking, Coinversa Pulse, 3-strategy signal engine with orderflow and 0-100 scores, pattern recognition and professional charting. Signals only — no automatic trading.",
  manifest: "/manifest.webmanifest",
  applicationName: "SIGNAL PRO VIP",
  appleWebApp: { capable: true, title: "SIGNAL PRO", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  themeColor: "#05080e",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
