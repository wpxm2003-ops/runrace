import type { Metadata, Viewport } from "next";
import { pageTitle } from "@/lib/seo";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AppShell } from "./_components/AppShell";
import { getAppUrl } from "@/lib/appUrl";
import { siteJsonLd } from "@/lib/structuredData";
import { JsonLd } from "./_components/JsonLd";
import { localeEntryScript } from "@/lib/i18n/localeEntryScript";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const APP_URL = getAppUrl();

const SITE_DESCRIPTION =
  "GPS로 러닝을 기록하고 페이스를 분석하고, 친구·크루와 거리 대결까지. 러닝이 게임이 되는 무료 러닝 앱 RunRace.";

export const metadata: Metadata = {
  metadataBase: new URL(APP_URL),
  title: {
    default: pageTitle("home", "ko"),
    template: "%s | RunRace",
  },
  description: SITE_DESCRIPTION,
  keywords: ["러닝 앱", "러닝 기록", "페이스 계산기", "러닝 크루", "러닝 대결", "마라톤 훈련"],
  manifest: "/manifest.webmanifest",
  // 네이버 서치어드바이저 사이트 소유 확인(공개 인증 코드). 지우면 소유 확인이 풀리니 유지한다.
  verification: {
    other: { "naver-site-verification": "538a9a21ff7cdc7b690809a7ea3b2bc9aed2fdc2" },
  },
  // iOS 홈 화면 추가 시 전체화면(standalone) PWA로 실행
  appleWebApp: {
    capable: true,
    title: "RunRace",
    statusBarStyle: "default",
  },
  icons: {
    icon: "/icons/icon-192.webp",
    apple: "/icons/icon-192.webp",
  },
  // 공개 페이지는 seo.ts가 페이지·언어별 twitter 문구로 덮어쓴다. 여기는 앱 내부 화면용 기본값.
  twitter: {
    card: "summary_large_image",
    title: "RunRace",
    description: SITE_DESCRIPTION,
    images: [`${APP_URL}/og-image.png`],
  },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // lang은 대표 언어(ko)로 굽고, 언어별 공개 페이지(/en·/es·/ja·/zh)는 빌드 직후
    // scripts/localize-html-lang.mjs가 정적 HTML의 lang을 그 언어로 바꾼다(정적 export라
    // 루트 layout이 경로를 모른다). 클라이언트에선 LocaleProvider가 실제 언어로 맞추므로
    // 서버 HTML과 값이 다를 수 있어 하이드레이션 경고를 끈다.
    <html
      lang="ko"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: localeEntryScript }} />
      </head>
      <body className="flex min-h-dvh flex-col">
        {/* 운영 주체·사이트(언어 무관). 앱 정보(SoftwareApplication)는 언어별 홈이 그 언어로 굽는다. */}
        <JsonLd data={siteJsonLd()} />
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
