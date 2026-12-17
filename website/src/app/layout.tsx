import type { Metadata } from "next";
import { Header } from "./navigation";
import "./globals.css";

const description = "Prasul Dev — AI engineer building intelligent assistants, business automation and computer vision systems.";

export const metadata: Metadata = {
  title: "Prasul Dev — AI Engineer & Builder",
  description,
  applicationName: "Prasul Dev Portfolio",
  openGraph: { title: "Prasul Dev — AI Engineer & Builder", description, type: "website" },
  twitter: { card: "summary_large_image", title: "Prasul Dev — AI Engineer & Builder", description },
  icons: { icon: "/mark.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#main">Skip to content</a>
        <Header />
        {children}
      </body>
    </html>
  );
}
