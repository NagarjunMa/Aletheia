import type { Metadata } from "next";
import { DM_Sans, Cormorant_Garamond } from "next/font/google";
import localFont from "next/font/local";
import { headers } from "next/headers";
import OpenSpeechWidget from "@/components/landing/OpenSpeechWidget";
import "./globals.css";
import { Providers } from "./providers";

const dmSans = DM_Sans({ subsets: ["latin"], variable: "--font-dm-sans" });
const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["300", "400"],
  style: ["normal", "italic"],
  variable: "--font-cormorant",
});

const flaviotte = localFont({
  src: [
    {
      path: "../public/fonts/Flaviotte.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "../public/fonts/Flaviotte.woff",
      weight: "400",
      style: "normal",
    },
  ],
  variable: "--font-flaviotte",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.aletheia.live"),
  title: {
    default: "AI LinkedIn Notes, Emails & Application Answers | Aletheia",
    template: "%s | Aletheia",
  },
  description:
    "Aletheia drafts LinkedIn notes, emails and job application answers from facts you approved, checks each draft against them, and never sends anything for you.",
  authors: [{ name: "Nagarjun Mallesh" }],
  icons: {
    icon: "/Aletheia.svg",
    apple: [
      { url: "/aletheia-apple-touch.png", sizes: "180x180", type: "image/png" },
    ],
  },
  // Titles and descriptions come from each page, so shared links describe the page itself.
  openGraph: { type: "website", locale: "en_US", siteName: "Aletheia" },
  twitter: { card: "summary_large_image" },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${dmSans.className} ${dmSans.variable} ${cormorant.variable} ${flaviotte.variable} aurora-grain`}
      >
        <Providers {...(nonce ? { nonce } : {})}>
          {children}
          <OpenSpeechWidget />
        </Providers>
      </body>
    </html>
  );
}
