import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Brine Barons",
  description: "A pirate game for 2-6 captains: sail, conquer islands, trade, dig up treasure and dodge the storm.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
