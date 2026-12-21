import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import VisitTracker from "./components/VisitTracker";
import WishlistLayer from "./components/WishlistLayer";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export const metadata: Metadata = {
  // Always the public domain, so shared links show the preview image (a Vercel deployment address asks for a login).
  metadataBase: new URL("https://preorder.daintyimport.com.ng"),
  title: "Dainty Import | China Preorders & Sourcing",
  description:
    "Preorders from Chinese suppliers. Transparent air & sea cargo estimates, custom sizes and colors, and direct WhatsApp ordering.",
  applicationName: "Dainty Import",
  keywords: ["China sourcing", "preorders", "Chinese suppliers", "Nigeria imports", "Dainty Import", "wholesale iPhone cases"],
  openGraph: {
    title: "Dainty Import | China Preorders",
    description:
      "Shop curated products from Chinese suppliers with clear air and sea shipping estimates.",
    siteName: "Dainty Import",
    type: "website",
    locale: "en_NG",
    images: [
      {
        url: "/opengraph-image.png",
        width: 1200,
        height: 630,
        alt: "Dainty Import",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Dainty Import | China Preorders",
    description:
      "Shop curated products from Chinese suppliers with clear air and sea shipping estimates.",
    images: ["/opengraph-image.png"],
  },
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/icon.png", type: "image/png" },
    ],
    apple: "/icon.png",
    shortcut: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full w-full antialiased`}
    >
      <body className="min-h-full w-full max-w-full overflow-x-hidden flex flex-col bg-stone-50 text-stone-900">
        {children}
        <VisitTracker />
        <WishlistLayer />
      </body>
    </html>
  );
}
