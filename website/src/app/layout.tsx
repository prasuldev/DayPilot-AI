import type { Metadata } from "next";
import { Header } from "./navigation";
import "./globals.css";

const description = "Discover the dave.ai AI portfolio: Jerusalem Bakery intelligence, DayPilot AI, Road Safety Assistant, and PhotoVision AI.";
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;

export const metadata: Metadata = {
  metadataBase: siteUrl ? new URL(siteUrl) : undefined,
  title: "dave.ai — AI Engineering & Projects",
  description,
  applicationName: "dave.ai",
  alternates: siteUrl ? { canonical: "/" } : undefined,
  openGraph: {
    title: "dave.ai — AI Engineering & Projects",
    description,
    siteName: "dave.ai",
    type: "website",
    url: siteUrl,
  },
  twitter: { card: "summary", title: "dave.ai — AI Engineering & Projects", description },
  icons: { icon: "/mark.svg" },
};

const themeScript = `try {
  var theme = localStorage.getItem('dave-ai-theme') || localStorage.getItem('davequant-theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch {}`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Header />
        {children}
      </body>
    </html>
  );
}
