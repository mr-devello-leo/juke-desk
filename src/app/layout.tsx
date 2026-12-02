import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SeasonalTheme } from "@/components/SeasonalTheme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "JukeDesk — 사내 공용 BGM 주크박스",
  description:
    "직원들이 유튜브 링크로 함께 대기열을 만들고 좋아요·스킵 투표하는 사무실 공용 BGM 주크박스",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full dark antialiased`}
    >
      <body className="min-h-full flex flex-col bg-zinc-950 text-zinc-100">
        <SeasonalTheme>{children}</SeasonalTheme>
      </body>
    </html>
  );
}
