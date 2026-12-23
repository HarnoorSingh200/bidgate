import type { Metadata } from "next";
import { Unbounded, Instrument_Sans, Geist_Mono } from "next/font/google";
import "./globals.css";

const display = Unbounded({ subsets: ["latin"], weight: ["600", "700", "800", "900"], variable: "--hv-display" });
const sans = Instrument_Sans({ subsets: ["latin"], variable: "--hv-sans" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--hv-mono" });

export const metadata: Metadata = {
  title: "BidGate · Know if you should bid before you read the bid",
  description:
    "BidGate reads every page of a US construction bid package, checks it against your company, and shows you the pages that decide whether you should bid.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
