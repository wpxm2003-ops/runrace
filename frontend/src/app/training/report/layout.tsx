import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "NSM Report",
  description: null,
  alternates: null,
  openGraph: null,
  twitter: null,
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default function ReportLayout({ children }: { children: React.ReactNode }) {
  return children;
}
