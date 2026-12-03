import type { Metadata } from "next";
import { JsonLd } from "@/app/_components/JsonLd";
import { koOnlyPageMetadata } from "@/lib/seo";
import { KO_CRUMBS } from "@/lib/seoPages";
import { breadcrumbJsonLd } from "@/lib/structuredData";

export const metadata: Metadata = koOnlyPageMetadata("guideApp");

export default function AppGuideLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd("ko", KO_CRUMBS.guideApp)} />
      {children}
    </>
  );
}
